import { posix } from 'node:path';
import { z } from 'zod';
import type { Track } from '@shared/types/library';
import { archiveIdSchema, toSourcePath, type ArchiveCollection, type ArchiveCredit, type SourceAlbum, type SourcePage } from '@shared/schemas/sources';
import { archiveUrl, openArchive } from './archive-request';
import { readJson, toResponse, withoutDocument } from './source-request';

/** What each choice of the search is limited to. The media type of a show leaves out the collections of the bands. See docs/app/internet-archive.md */
const filters: Record<ArchiveCollection, string> = {
  live: 'collection:etree AND mediatype:etree',
  publicDomain: 'mediatype:audio AND licenseurl:*publicdomain*',
};

/** The collections every show of the Live Music Archive can be in, none of them the one of its band */
const sharedCollections = ['etree', 'stream_only'];

/** The search answers an error past this many results */
const searchLimit = 10_000;
/** A search or an item that is not there as a whole after this long fails */
const jsonTimeout = 30_000;
const maxCoverBytes = 16 * 1024 ** 2;
const maxAudioBytes = 4 * 1024 ** 3;

/** An item plays in one format, the first of these that it has files in: lossless first. Shorten is not played */
const formats = [
  ['24bit Flac', 'FLAC'],
  ['Flac', 'FLAC'],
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

const itemSchema = z.object({
  metadata: z.object({ title: text, creator: text, date: text }),
  files: z.array(fileSchema),
});

/** What the Archive answers for an item that is gone, with the status 200 */
const goneSchema = z.strictObject({});

// the metadata alone of an item: a collection can be one name or a list of them, and an item that is gone has no result
const creditSchema = z.object({
  result: z
    .object({
      title: text,
      rights: text,
      collection: z
        .union([z.string().transform((name) => [name]), z.array(z.string())])
        .optional()
        .catch(undefined),
    })
    .optional(),
});

const searchSchema = z.object({
  response: z.object({
    numFound: z.number(),
    docs: z.array(z.object({ identifier: z.string(), title: text, creator: text, date: text })),
  }),
});

type Item = z.infer<typeof itemSchema>;
type File = z.infer<typeof fileSchema>;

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

const toTracks = (identifier: string, { metadata, files }: Item): Track[] => {
  const playable = files.filter((file) => String(file.private) !== 'true' && archiveIdSchema.safeParse(`${identifier}:${file.name}`).success);
  const [format, codec] = formats.find(([name]) => playable.some((file) => file.format === name)) ?? [];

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
    lossless: Number(codec === 'FLAC'),
  }));
};

const toAlbum = ({ identifier, title, creator, date }: z.infer<typeof searchSchema>['response']['docs'][number]): SourceAlbum => ({
  id: identifier,
  title: title ?? identifier,
  artist: creator ?? '',
  year: yearOf(date),
  coverArt: identifier,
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
  /** Whether each item that was asked for is gone, kept while the app runs */
  const gone = new Map<string, boolean>();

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

  const metadataOf = async (identifier: string) => creditSchema.parse(await getJson(archiveUrl(`/metadata/${identifier}/metadata`))).result;

  /** The metadata of an item with its files; none for an item that is gone */
  const itemOf = async (identifier: string) => {
    const body = await getJson(archiveUrl(`/metadata/${identifier}`));
    const isEmpty = goneSchema.safeParse(body).success;
    gone.set(identifier, isEmpty);

    return isEmpty ? undefined : body;
  };

  return {
    /** Asks the Archive once for each item; fails when it can not be asked */
    isGone: async (identifier: string) => gone.get(identifier) ?? (await itemOf(identifier)) === undefined,
    /** Whether an answer said that the item is gone, without asking the Archive */
    wasFoundGone: (identifier: string) => gone.get(identifier) === true,
    /** The collection of the band of a live show, whose rights notice its page shows; none for any other item */
    creditOf: async (id: string): Promise<ArchiveCredit> => {
      const collections = (await metadataOf(archiveIdSchema.parse(id).identifier))?.collection ?? [];
      if (!collections.includes('etree')) return {};

      const band = collections.find((name) => !sharedCollections.includes(name) && !name.startsWith('fav-'));
      const identifier = archiveIdSchema.safeParse(band).data?.identifier;
      if (!identifier) return {};

      const collection = await metadataOf(identifier);
      return { collection: { identifier, name: collection?.title ?? identifier, notice: collection?.rights } };
    },
    /** A page of the items of a choice: what the words find, or the most downloaded ones without a word */
    search: async (collection: ArchiveCollection, typed: string, start: number, size: number): Promise<SourcePage> => {
      const reachable = Math.floor(searchLimit / size) * size;
      if (start >= reachable) return { items: [] };

      const words = wordsOf(typed);
      const url = archiveUrl('/advancedsearch.php');
      url.search = new URLSearchParams([
        ['q', words ? `(${words}) AND ${filters[collection]}` : filters[collection]],
        ...['identifier', 'title', 'creator', 'date'].map((field) => ['fl[]', field]),
        ...(words ? [] : [['sort[]', 'downloads desc']]),
        ['rows', String(size)],
        ['page', String(Math.floor(start / size) + 1)],
        ['output', 'json'],
      ]).toString();
      const { response } = searchSchema.parse(await getJson(url));

      return { total: Math.min(response.numFound, reachable), items: response.docs.map(toAlbum) };
    },
    tracksOf: async (id: string) => {
      const { identifier } = archiveIdSchema.parse(id);
      const body = await itemOf(identifier);
      if (body === undefined) throw new Error(`The Archive has no item ${identifier}`);

      return toTracks(identifier, itemSchema.parse(body));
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

      return identifier ? media(archiveUrl(`/services/img/${identifier}`), maxCoverBytes, signal) : notFound();
    },
  };
};
