import { z } from 'zod';
import { backgroundTasksSchema } from './background-tasks';
import { folderSchema } from './folders';
import { failedLoudnessTrackSchema, loudnessProgressSchema } from './loudness';
import { playlistImportReportSchema } from './playlists';
import { radioOptionKindSchema, radioOptionSchema, radioStationSchema, radioTagSchema } from './radio';
import { updateStateSchema } from './update';
import { remoteHostStateSchema } from './remote-host';
import { remoteNearbySchema } from './remote-nearby';
import { remoteListenerStateSchema } from './remote-listener';
import { trackSchema } from './library';
import {
  plexAccountSchema,
  sourceBrowsedSchema,
  sourceCertificateReadSchema,
  sourceDiscoveredSchema,
  sourceServerFailedSchema,
  sourceServerInfoSchema,
} from './sources';
import { radioSearchSchema } from '../types/radio-query';

// what the main process sends to the page, by channel; a message of the wrong shape is dropped by the page (client/services/on-message.ts)
export const artistPhotoFailureSchema = z.enum(['unreadable', 'tooLarge', 'notImage', 'searchFailed', 'downloadFailed']);

export const albumCoverFailureSchema = artistPhotoFailureSchema;

const radioStreamSchema = radioStationSchema.pick({ uuid: true });

export const messageSchemas = {
  STORE_FOLDERS: z.object({ folders: z.array(folderSchema) }),
  FOLDERS_ADDED_TO_LIBRARY: z.object({ folders: z.array(folderSchema) }),
  OFFLINE_FOLDERS: z.object({ folders: z.array(z.string()) }),
  /** The codecs of the library that no decoder plays, with the ffmpeg decoders that would */
  MISSING_DECODERS: z.object({ codecs: z.record(z.string(), z.array(z.string())) }),
  LOUDNESS_STATUS: loudnessProgressSchema,
  POWER_SAVING: z.object({ saving: z.boolean() }),
  SOFTWARE_RENDERING: z.object({ software: z.boolean() }),
  LOUDNESS_FAILED: z.object({ tracks: z.array(failedLoudnessTrackSchema) }),
  ARTIST_PHOTO_FAILED: z.object({ reason: artistPhotoFailureSchema }),
  ALBUM_COVER_FAILED: z.object({ reason: albumCoverFailureSchema }),
  ALBUM_COVER_CANDIDATES: z.object({ query: z.string(), candidates: z.array(z.object({ name: z.string(), picture: z.string() })) }),
  ALBUM_COVER_CHANGED: z.object({ path: z.string(), title: z.string(), cover: z.string().nullable() }),
  ARTIST_PHOTO_CANDIDATES: z.object({ query: z.string(), candidates: z.array(z.object({ name: z.string(), picture: z.string() })) }),
  BACKGROUND_TASKS: backgroundTasksSchema,
  MAXIMIZED_APP: z.object({ maximized: z.boolean() }),
  SET_PLAYING: z.object({ isPlaying: z.boolean() }),
  LAUNCHER_STATE: z.object({ available: z.boolean(), enabled: z.boolean(), offered: z.boolean(), external: z.boolean() }),
  REMOTE_HOST_STATE: remoteHostStateSchema,
  REMOTE_LISTENER_STATE: remoteListenerStateSchema,
  REMOTE_NEARBY: remoteNearbySchema,
  UPDATE_STATE: updateStateSchema,
  CLICKED_URL: z.object({ playlist: z.array(z.object({ file: z.string(), title: z.string().optional() })), url: z.string() }),
  SCANNING_FILE: z.object({ fileName: z.string(), progress: z.number(), totalCount: z.number() }),
  SCANNING_FOLDER: z.object({ folder: z.string() }),
  RADIO_STATIONS: z.object({ query: radioSearchSchema, stations: z.array(radioStationSchema), hasMore: z.boolean().optional(), error: z.string().optional() }),
  RADIO_TAGS_LOADED: z.object({ tags: z.array(radioTagSchema) }),
  RADIO_OPTIONS_LOADED: z.object({ kind: radioOptionKindSchema, options: z.array(radioOptionSchema) }),
  RADIO_STREAM_TITLE: radioStreamSchema.extend({ title: z.string() }),
  RADIO_STREAM_RATE: radioStreamSchema.extend({ sampleRate: z.number() }),
  RADIO_STREAM_FAILED: radioStreamSchema.extend({ error: z.string() }),
  RADIO_STREAM_ART: radioStreamSchema.extend({ title: z.string(), art: z.string().optional() }),
  SOURCE_SERVERS_LOADED: z.object({ servers: z.array(sourceServerInfoSchema) }),
  SOURCE_SERVER_FAILED: sourceServerFailedSchema,
  SOURCE_CERTIFICATE_READ: sourceCertificateReadSchema,
  SOURCE_BROWSED: sourceBrowsedSchema,
  SOURCE_DISCOVERED: sourceDiscoveredSchema,
  PLEX_ACCOUNT: plexAccountSchema,
  // the items of these are checked one by one by the page, which leaves out the ones it cannot show (saved by a newer version)
  FAVOURITES: z.object({ favourites: z.array(z.unknown()) }),
  HISTORY: z.object({ history: z.array(z.unknown()) }),
  PLAYLISTS: z.object({ playlists: z.array(z.unknown()) }),
  /** The files that the system opened with the app, which the page plays; they are read by the main process (docs/app/open-files.md) */
  OPENED_FILES: z.object({ tracks: z.array(trackSchema) }),
  TRACK_CUT_SHORT: z.object({ path: z.string() }),
  /** An item that the page asked about and that the Archive no longer has */
  ARCHIVE_ITEM_GONE: z.object({ identifier: z.string() }),
  ARCHIVE_ITEM_THERE: z.object({ identifier: z.string() }),
  PLAYLIST_IMPORT_REPORT: z.object({ reports: z.array(playlistImportReportSchema) }),
};

/** The channels whose message has no content */
export const emptyMessage = z.record(z.string(), z.never());
