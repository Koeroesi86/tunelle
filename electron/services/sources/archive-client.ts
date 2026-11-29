import { posix } from 'node:path';
import { z } from 'zod';
import type { Track } from '@shared/types/library';
import {
  archiveIdSchema,
  toSourcePath,
  type ArchiveCollection,
  type ArchiveCredit,
  type ArchiveSearch,
  type ArchiveSort,
  type SourceAlbum,
  type SourcePage,
} from '@shared/schemas/sources';
import { hasDecoder } from '../../protocols/ffmpeg-decoders';
import { createCoverCache } from './archive-covers';
import { archiveUrl, openArchive } from './archive-request';
import { createCachedLoad, createExpiringCache } from './expiring-cache';
import { readJson, toResponse, withoutDocument } from './source-request';

/** What each choice of the search is limited to. The media type of a show leaves out the collections of the bands. See docs/app/internet-archive.md */
const filters: Record<ArchiveCollection, string> = {
  live: 'collection:etree AND mediatype:etree',
  publicDomain: 'mediatype:audio AND licenseurl:*publicdomain*',
};

/** What the search is asked to sort by for each order. See docs/app/internet-archive-search.md */
const orders: Record<ArchiveSort, string> = {
  week: 'week desc',
  added: 'publicdate desc',
  newest: 'date desc',
  oldest: 'date asc',
};

/** A show that may only be streamed holds its lossless files private. Shorten only where ffmpeg decodes it */
const losslessFilter = async () => {
  const shorten = (await hasDecoder('shorten')) ? ' OR "Shorten"' : '';

  return `format:("Flac" OR "24bit Flac"${shorten}) AND NOT collection:stream_only`;
};

/** The collections every show of the Live Music Archive can be in, none of them the one of its band */
const sharedCollections = ['etree', 'stream_only'];

/** The formats of a picture that was uploaded to an item. A PNG alone is mostly a waveform that the Archive drew */
const pictureFormats = ['JPEG', 'Item Image', 'GIF', 'Animated GIF'];

/** The search answers an error past this many results */
const searchLimit = 10_000;
/** A search or an item that is not there as a whole after this long fails */
const jsonTimeout = 30_000;
const maxCoverBytes = 16 * 1024 ** 2;
const maxAudioBytes = 4 * 1024 ** 3;

/** How long each answer is kept, and how many of them. See docs/app/internet-archive.md */
const hour = 60 * 60_000;
const itemCache = { expiresAfter: hour, limit: 50 };
const bandCache = { expiresAfter: 24 * hour, limit: 100 };
const goneCache = { expiresAfter: hour, limit: 1000 };

/** An item plays in one format, the first of these that it has files in: lossless first. Shorten only where ffmpeg decodes it */
const formats = [
  ['24bit Flac', 'FLAC'],
  ['Flac', 'FLAC'],
  ['Shorten', 'SHORTEN'],
  ['VBR MP3', 'MP3'],
  ['320Kbps MP3', 'MP3'],
  ['256Kbps MP3', 'MP3'],
  ['192Kbps MP3', 'MP3'],
  ['160Kbps MP3', 'MP3'],
  ['128Kbps MP3', 'MP3'],
  ['MP3', 'MP3'],
  ['96Kbps MP3', 'MP3'],
  ['64Kbps MP3', 'MP3'],
  ['Ogg Vorbis', 'VORBIS'],
] as const;

const preferredFormat = (names: (string | undefined)[]) => formats.find(([name]) => names.includes(name)) ?? [];

const isLossless = (codec: string | undefined) => Number(codec === 'FLAC' || codec === 'SHORTEN');

/** What a stream-only item does not hand out, though a search lists it */
const withheldFormats = new Set<string>(formats.filter(([, codec]) => isLossless(codec)).map(([name]) => name));

// a field of the metadata may be a list, as an item with two creators has
const text = z
  .union([z.string(), z.number().transform(String), z.array(z.string()).transform((values) => values.join(', '))])
  .optional()
  .catch(undefined);

const fileSchema = z.object({
  name: z.string(),
  format: text,
  /** A file that the Archive does not hand out, such as the original of a show that may only be streamed */
  private: z.union([z.string(), z.boolean()]).optional(),
  title: text,
  creator: text,
  track: text,
  length: text,
});

// a collection of an item can be one name or a list of them
const names = z
  .union([z.string().transform((name) => [name]), z.array(z.string())])
  .optional()
  .catch(undefined);

const itemSchema = z.object({
  metadata: z.object({ title: text, creator: text, date: text, collection: names }),
  files: z.array(fileSchema),
});

/** What the Archive answers for an item that is gone, with the status 200 */
const goneSchema = z.strictObject({});

// the metadata alone of the collection of a band: one that is gone has no result
const bandSchema = z.object({
  result: z.object({ title: text, rights: text }).optional(),
});

const searchSchema = z.object({
  response: z.object({
    numFound: z.number(),
    docs: z.array(z.object({ identifier: z.string(), title: text, creator: text, date: text, format: names, collection: names })),
  }),
});

type Item = z.infer<typeof itemSchema>;
type File = z.infer<typeof fileSchema>;
type Found = z.infer<typeof searchSchema>['response']['docs'][number];

const yearOf = (date: string | undefined) => /^\d{4}/.exec(date ?? '')?.[0] ?? '';

/** `96.98`, `01:37` or `1:02:03` */
const secondsOf = (length: string | undefined) => {
  const seconds = length?.split(':').reduce((total, part) => total * 60 + Number(part), 0);
  return seconds && Number.isFinite(seconds) ? seconds : null;
};

/** `1` or `1/17` */
const numberOf = ({ track }: File) => Number.parseInt(track ?? '', 10) || undefined;

/** By the track numbers when each file has its own, and else by the names: the numbers of a show often start again on each disc */
const inOrder = (files: File[]) => {
  const numbered = new Set(files.map(numberOf).filter(Boolean)).size === files.length;
  const byName = (a: File, b: File) => a.name.localeCompare(b.name, 'en', { numeric: true });

  return [...files].sort(numbered ? (a, b) => Number(numberOf(a)) - Number(numberOf(b)) : byName);
};

/** Whether there are Shorten files and the bundled ffmpeg has the decoder, which it is only asked about for them */
const playsShorten = async (names: (string | undefined)[]) => names.includes('Shorten') && hasDecoder('shorten');

const toTracks = async (identifier: string, { metadata, files }: Item): Promise<Track[]> => {
  const handedOut = files.filter((file) => String(file.private) !== 'true' && archiveIdSchema.safeParse(`${identifier}:${file.name}`).success);
  const shorten = await playsShorten(handedOut.map(({ format }) => format));
  const playable = handedOut.filter((file) => shorten || file.format !== 'Shorten');
  const [format, codec] = preferredFormat(playable.map((file) => file.format));

  return inOrder(playable.filter((file) => format && file.format === format)).map((file) => ({
    path: toSourcePath({ source: 'archive', serverId: 'archive', id: `${identifier}:${file.name}` }),
    title: file.title || posix.basename(file.name, posix.extname(file.name)),
    artist: file.creator || metadata.creator || '',
    album: metadata.title ?? identifier,
    year: yearOf(metadata.date),
    track: String(numberOf(file) ?? ''),
    disk: '',
    genre: '',
    picture: null,
    duration: secondsOf(file.length),
    codec: codec ?? null,
    bitrate: null,
    lossless: isLossless(codec),
  }));
};

/** The collection of the band of a live show; none for any other item */
const bandIn = (collections: string[] = []) => {
  if (!collections.includes('etree')) return undefined;

  const band = collections.find((name) => !sharedCollections.includes(name) && !name.startsWith('fav-'));
  return archiveIdSchema.safeParse(band).data?.identifier;
};

/** The item whose picture is the cover: a show without an uploaded one has that of its band. See docs/app/internet-archive-covers.md */
const coverOf = ({ identifier, format, collection }: Found) =>
  format?.some((name) => pictureFormats.includes(name)) ? identifier : (bandIn(collection) ?? identifier);

/** The formats of a found item that its album page can choose from, as far as a search tells. See docs/app/internet-archive.md */
const offeredBy = ({ format = [], collection }: Found) => (collection?.includes('stream_only') ? format.filter((name) => !withheldFormats.has(name)) : format);

const formatOf = (found: Found, shorten: boolean) => {
  const [format, codec] = preferredFormat(offeredBy(found).filter((name) => shorten || name !== 'Shorten'));

  return codec && { codec, lossless: isLossless(codec), bitDepth: format === '24bit Flac' ? 24 : undefined };
};

const toAlbum = (found: Found, shorten: boolean): SourceAlbum => ({
  id: found.identifier,
  title: found.title ?? found.identifier,
  artist: found.creator ?? '',
  year: yearOf(found.date),
  coverArt: coverOf(found),
  ...formatOf(found, shorten),
});

/** The words of what was typed: nothing of it is read as a part of the query language, so it cannot widen the filter */
const wordsOf = (typed: string) =>
  typed
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}'’]+/gu, ' ')
    .trim();

const notFound = () => new Response(undefined, { status: 404 });

/** Ends the body with an error when it is longer than it may be */
const limitedTo = (response: Response, limit: number) => {
  let length = 0;
  const counted = new TransformStream<Uint8Array, Uint8Array>({
    transform: (chunk, controller) => {
      length += chunk.length;
      if (length > limit) controller.error(new Error('The answer of the Archive is too long'));
      else controller.enqueue(chunk);
    },
  });

  return new Response(response.body?.pipeThrough(counted), response);
};

/** The calls of the Internet Archive, which has no account or key. An item is an album. See docs/app/internet-archive.md */
export const createArchiveClient = (userAgent: string) => {
  const headers = { 'User-Agent': userAgent };
  /** Whether each item that was asked for is gone */
  const gone = createExpiringCache<boolean>(goneCache);

  const getJson = async (url: URL) => {
    const abort = new AbortController();
    const deadline = setTimeout(() => abort.abort(), jsonTimeout);
    const read = async () => {
      const response = await openArchive(url, headers, abort.signal);
      if (!response) throw new Error(`${url.host} sent the request somewhere else`);

      return readJson(response, url.host);
    };

    return read().finally(() => clearTimeout(deadline));
  };

  const media = async (url: URL, limit: number, signal: AbortSignal, range?: string) => {
    const response = await openArchive(url, { ...headers, ...(range ? { Range: range } : {}) }, signal);

    return response ? withoutDocument(limitedTo(toResponse(response), limit)) : notFound();
  };

  const covers = createCoverCache((url, signal) => media(url, maxCoverBytes, signal));

  /** The metadata of an item with its files, which all that is told of an item comes from; none for an item that is gone */
  const itemOf = createCachedLoad(itemCache, async (identifier) => {
    const body = await getJson(archiveUrl(`/metadata/${identifier}`));
    const isEmpty = goneSchema.safeParse(body).success;
    gone.set(identifier, isEmpty);

    return isEmpty ? undefined : itemSchema.parse(body);
  });

  const bandOf = createCachedLoad(bandCache, async (identifier) => bandSchema.parse(await getJson(archiveUrl(`/metadata/${identifier}/metadata`))).result);

  // an answer that is not empty says that the item is there, also when nothing else of it can be read
  const askWhetherGone = (identifier: string) =>
    itemOf(identifier).then(
      (item) => item === undefined,
      (error: unknown) => (gone.get(identifier) === false ? false : Promise.reject(error))
    );

  return {
    /** Asks the Archive when no answer is fresh; fails when it can not be asked */
    isGone: async (identifier: string) => gone.get(identifier) ?? askWhetherGone(identifier),
    /** Whether the last answer said that the item is gone, without asking the Archive */
    wasFoundGone: (identifier: string) => gone.last(identifier) === true,
    /** The collection of the band of a live show, whose rights notice its page shows; none for any other item */
    creditOf: async (id: string): Promise<ArchiveCredit> => {
      const identifier = bandIn((await itemOf(archiveIdSchema.parse(id).identifier))?.metadata.collection);
      if (!identifier) return {};

      const collection = await bandOf(identifier);
      return { collection: { identifier, name: collection?.title ?? identifier, notice: collection?.rights } };
    },
    /** A page of what the words and filters find in a choice. Without a sort the Archive's relevance, or the most downloaded items without a word */
    search: async ({ collection, query, start, size, sort, lossless, decade }: ArchiveSearch): Promise<SourcePage> => {
      const reachable = Math.floor(searchLimit / size) * size;
      if (start >= reachable) return { items: [] };

      const words = wordsOf(query);
      const limit = lossless && (await losslessFilter());
      const clauses = [words && `(${words})`, filters[collection], limit, decade && `year:[${decade} TO ${decade + 9}]`];
      const unchosen = words ? undefined : 'downloads desc';
      const order = sort ? orders[sort] : unchosen;
      const url = archiveUrl('/advancedsearch.php');
      url.search = new URLSearchParams([
        ['q', clauses.filter(Boolean).join(' AND ')],
        ...['identifier', 'title', 'creator', 'date', 'format', 'collection'].map((field) => ['fl[]', field]),
        ...(order ? [['sort[]', order]] : []),
        ['rows', String(size)],
        ['page', String(Math.floor(start / size) + 1)],
        ['output', 'json'],
      ]).toString();
      const { response } = searchSchema.parse(await getJson(url));

      const shorten = await playsShorten(response.docs.flatMap(offeredBy));

      return { total: Math.min(response.numFound, reachable), items: response.docs.map((doc) => toAlbum(doc, shorten)) };
    },
    tracksOf: async (id: string) => {
      const { identifier } = archiveIdSchema.parse(id);
      const item = await itemOf(identifier);
      if (!item) throw new Error(`The Archive has no item ${identifier}`);

      return toTracks(identifier, item);
    },
    /** The file as the Archive holds it, with the range of the request */
    stream: async (id: string, range: string | undefined, signal: AbortSignal) => {
      const { identifier, file } = archiveIdSchema.safeParse(id).data ?? {};
      if (!identifier || !file) return notFound();

      const path = file.split('/').map(encodeURIComponent).join('/');
      return media(archiveUrl(`/download/${identifier}/${path}`), maxAudioBytes, signal, range);
    },
    cover: async (id: string, signal: AbortSignal) => {
      const identifier = archiveIdSchema.safeParse(id).data?.identifier;

      return identifier ? covers(archiveUrl(`/services/img/${identifier}`), signal) : notFound();
    },
  };
};
