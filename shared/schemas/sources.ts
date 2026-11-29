import { z } from 'zod';
import { audioFormatSchema, trackSchema } from './library';

// the online sources that have servers of the user (docs/app/sources.md)

export const sourceKindSchema = z.enum(['subsonic', 'jellyfin', 'plex']);
export type SourceKind = z.infer<typeof sourceKindSchema>;

const serverIdSchema = z.uuid();

const libraryKindSchema = z.enum(['albums', 'artists', 'tracks']);
const librarySortSchema = z.enum(['title', 'recent']);
export type LibraryKind = z.infer<typeof libraryKindSchema>;
export type LibrarySort = z.infer<typeof librarySortSchema>;

/** The parts of the local navigation a kind of server can show beside its drill down: only the sections and orders it lists are offered, an empty one has no library. See docs/app/sources.md */
export interface SourceCapabilities {
  library?: { sections: readonly LibraryKind[]; sorts: readonly LibrarySort[] };
}

export const sourceCapabilities: Record<SourceKind, SourceCapabilities> = {
  // Subsonic has no call that lists all songs, and lists its artists by name only
  subsonic: { library: { sections: ['albums', 'artists'], sorts: ['recent', 'title'] } },
  jellyfin: { library: { sections: ['albums', 'artists', 'tracks'], sorts: ['recent', 'title'] } },
  plex: { library: { sections: ['albums', 'artists', 'tracks'], sorts: ['recent', 'title'] } },
};

/** What a track of a server is called: `<source>:<serverId>:<id>`, the id is whatever the server calls the song and may hold a colon */
const serverPathSchema = z
  .string()
  .regex(/^[a-z]+:[^:]+:.+$/)
  .transform((path) => {
    const [source, serverId, ...id] = path.split(':');
    return { source, serverId, id: id.join(':') };
  })
  .pipe(z.object({ source: sourceKindSchema, serverId: serverIdSchema, id: z.string().max(512) }));

/** A file name may hold a colon, and the folders it is in: only the first colon ends the identifier */
const splitArchiveId = (id: string) => {
  const [identifier, ...file] = id.split(':');
  return { identifier, ...(file.length > 0 ? { file: file.join(':') } : {}) };
};

// the two end up in the path of an address, so no segment may lead out of it
const archiveItemSchema = z.object({
  identifier: z.string().regex(/^(?!\.)[\w.-]+$/),
  file: z
    .string()
    .refine((file) => file.split('/').every((segment) => !['', '.', '..'].includes(segment)))
    .optional(),
});

/** The id of the Internet Archive: `<identifier>[:<file>]`, without a file it names the item, for its album and cover */
export const archiveIdSchema = z.string().max(512).transform(splitArchiveId).pipe(archiveItemSchema);

const archivePrefix = 'archive:';

/** A service has no server of the user, so its path is `archive:<id>` and its name stands where a server has its id. See docs/app/sources.md */
const archivePathSchema = z
  .string()
  .startsWith(archivePrefix)
  .transform((path) => ({ source: 'archive', serverId: 'archive', id: path.slice(archivePrefix.length) }))
  .pipe(
    z.object({
      source: z.literal('archive'),
      serverId: z.literal('archive'),
      id: z.string().refine((id) => archiveIdSchema.safeParse(id).success),
    })
  );

/** The item of the Archive that a path names, of a track or an album; none for any other path */
export const archiveItemOf = (path: string) => {
  const ref = archivePathSchema.safeParse(path).data;

  return ref && archiveIdSchema.parse(ref.id).identifier;
};

export const sourcePathSchema = z.union([serverPathSchema, archivePathSchema]);
export type SourceRef = z.infer<typeof sourcePathSchema>;

export const toSourcePath = ({ source, serverId, id }: { source: SourceRef['source']; serverId: string; id: string }) =>
  source === 'archive' ? `${archivePrefix}${id}` : `${source}:${serverId}:${id}`;

const httpUrl = z.url({ protocol: /^https?$/ }).transform((value) => value.replace(/\/+$/, ''));

/** A server that answered on the network: the user chooses it and gives the login, nothing of it is kept */
export const discoveredServerSchema = z.object({ id: z.string().min(1).max(100), name: z.string().min(1).max(100), url: httpUrl });
export type DiscoveredServer = z.infer<typeof discoveredServerSchema>;

/** A server as the user entered it, without the password */
export const sourceServerSchema = z.object({
  id: serverIdSchema,
  kind: sourceKindSchema,
  name: z.string().trim().min(1).max(100),
  url: httpUrl,
  username: z.string().min(1).max(200),
  /** The certificate (PEM) that the user approved for this server, every call is pinned to it. Without one the certificate must be valid */
  certificate: z.string().min(1).optional(),
});
export type SourceServer = z.infer<typeof sourceServerSchema>;

/** What the page sends to add or change a server: the password is sent once and never comes back */
export const sourceServerInputSchema = sourceServerSchema.extend({ password: z.string().min(1).max(500) });

/** What a search of the Internet Archive is limited to. See docs/app/internet-archive.md */
export const archiveCollectionSchema = z.enum(['live', 'publicDomain']);
export type ArchiveCollection = z.infer<typeof archiveCollectionSchema>;

/** The orders a search of the Internet Archive can be asked in, beside its own. See docs/app/internet-archive-search.md */
export const archiveSortSchema = z.enum(['week', 'added', 'newest', 'oldest']);
export type ArchiveSort = z.infer<typeof archiveSortSchema>;

/** The decades a search can be limited to, the earliest show of the Live Music Archive is of 1959 */
export const archiveDecades = [2020, 2010, 2000, 1990, 1980, 1970, 1960, 1950] as const;
const archiveDecadeSchema = z.literal(archiveDecades);
export type ArchiveDecade = z.infer<typeof archiveDecadeSchema>;

/** A page of a list that is answered in pages */
const pageShape = { start: z.number().int().min(0).max(1_000_000), size: z.number().int().min(1).max(200) };

/** What the page asks of a server to show: the artists, the albums of an artist, or a search. The tracks of an album are a route (`/source/album`) */
export const sourceBrowseSchema = z.discriminatedUnion('what', [
  z.object({ what: z.literal('artists'), serverId: serverIdSchema }),
  z.object({ what: z.literal('albums'), serverId: serverIdSchema, id: z.string().min(1).max(512) }),
  z.object({ what: z.literal('search'), serverId: serverIdSchema, query: z.string().trim().min(1).max(200) }),
  /** A page of everything a server has of a kind, in an order: the albums, the artists or the songs of a library */
  z.object({
    what: z.literal('library'),
    serverId: serverIdSchema,
    kind: libraryKindSchema,
    sort: librarySortSchema,
    ...pageShape,
  }),
  /** A page of the items of the Internet Archive that the words and filters find; without a sort the most relevant ones, or the most downloaded ones without a word */
  z.object({
    what: z.literal('archive'),
    serverId: z.literal('archive'),
    collection: archiveCollectionSchema,
    query: z.string().trim().max(200),
    sort: archiveSortSchema.optional(),
    lossless: z.boolean().optional(),
    decade: archiveDecadeSchema.optional(),
    ...pageShape,
  }),
]);
export type SourceBrowse = z.infer<typeof sourceBrowseSchema>;
/** What the Internet Archive is searched with */
export type ArchiveSearch = Omit<Extract<SourceBrowse, { what: 'archive' }>, 'what' | 'serverId'>;

const sourceArtistSchema = z.object({
  id: z.string(),
  name: z.string(),
  albumCount: z.number().optional(),
  /** The id of the photo, which the server names */
  coverArt: z.string().optional(),
});
export type SourceArtist = z.infer<typeof sourceArtistSchema>;

const sourceAlbumSchema = z.object({
  id: z.string(),
  title: z.string(),
  artist: z.string(),
  year: z.string(),
  /** Not every server tells it in a list: Plex does not */
  songCount: z.number().optional(),
  /** The id of the cover, which the server names; it is asked for through the protocol and never as an address of the server */
  coverArt: z.string().optional(),
  /** What its tracks play as, where a list tells it: the Internet Archive does */
  ...audioFormatSchema.pick({ codec: true, bitDepth: true, lossless: true }).partial().shape,
});
export type SourceAlbum = z.infer<typeof sourceAlbumSchema>;

const sourceSearchResultSchema = z.object({
  artists: z.array(sourceArtistSchema),
  albums: z.array(sourceAlbumSchema),
  tracks: z.array(trackSchema),
});
export type SourceSearchResult = z.infer<typeof sourceSearchResultSchema>;

/** What the page of an item of the Archive credits beside the item itself: the collection of the band of a live show, with its rights notice as the Archive holds it (it may hold HTML) */
export const archiveCreditSchema = z.object({
  collection: z.object({ identifier: z.string(), name: z.string(), notice: z.string().optional() }).optional(),
});
export type ArchiveCredit = z.infer<typeof archiveCreditSchema>;

const archiveIdentifierSchema = archiveIdSchema.transform(({ identifier }) => identifier);

/** The item of the Archive, or the collection, whose page on archive.org the user opens */
export const archivePageSchema = z.object({ identifier: archiveIdentifierSchema });

/** The items of the Archive that the page shows or has queued, which it asks to be told of when they are gone */
export const archiveItemsSchema = z.object({ identifiers: z.array(archiveIdentifierSchema).max(10_000) });

export const sourceServerInfoSchema = sourceServerSchema.extend({ protected: z.boolean() });

/** What the main process answers to a browse: the list of the request, which the request tells the kind of; a server that does not count its items tells no total */
const sourcePageSchema = z.object({
  total: z.number().int().optional(),
  items: z.union([z.array(sourceArtistSchema), z.array(sourceAlbumSchema), z.array(trackSchema)]),
});
export type SourcePage = z.infer<typeof sourcePageSchema>;

const sourceBrowseResultSchema = z.union([
  z.array(sourceArtistSchema),
  z.array(sourceAlbumSchema),
  z.array(trackSchema),
  sourceSearchResultSchema,
  sourcePageSchema,
]);
export type SourceBrowseResult = z.infer<typeof sourceBrowseResultSchema>;

export const sourceBrowsedSchema = z.object({ request: sourceBrowseSchema, result: sourceBrowseResultSchema.optional(), error: z.string().optional() });
export const sourceDiscoveredSchema = z.object({ servers: z.array(discoveredServerSchema), error: z.string().optional() });
/** Where the sign in with plex.tv is: waiting for the user to approve it in the browser, the servers of the account (the names only), or failed */
export const plexAccountSchema = z.object({
  status: z.enum(['waiting', 'servers', 'failed']),
  servers: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  error: z.string().optional(),
});
export type PlexAccount = z.infer<typeof plexAccountSchema>;
export const sourceServerFailedSchema = z.object({ id: z.string().optional(), error: z.string(), code: z.number().optional() });
export const sourceCertificateReadSchema = z.object({ url: z.string(), certificate: z.string(), code: z.string() });

/** A server as the page shows it: `protected` is false when the password is kept in plain text, as the system has no keyring to encrypt it with */
export type SourceServerInfo = z.infer<typeof sourceServerInfoSchema>;
