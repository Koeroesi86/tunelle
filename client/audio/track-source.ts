import type { Track } from '@shared/types/library';
import { localUrl } from '../services/local-url';
import { isSourcePath } from '../domain/source-track';
import { radioUuidOf } from '../domain/radio-track';
import { remoteKeyOf } from '../domain/remote-track';

/** How often the address of a file was renewed */
const renewals = new Map<string, number>();

/** Gives a file whose data ended early an address of its own, as Chromium answers the old one with what it kept of it. See docs/app/playback-failures.md */
export const renewAddress = (path: string) => void renewals.set(path, (renewals.get(path) ?? 0) + 1);

const renewedOf = (path: string): Record<string, string> => (renewals.has(path) ? { renewed: String(renewals.get(path)) } : {});

const fileAddress = (path: string) => localUrl(`/track?path=${encodeURIComponent(path)}${renewals.has(path) ? `&renewed=${renewals.get(path)}` : ''}`);

/** The address an audio element plays a track from: a station through the local protocol, a file by its path, and never an address of the web */
export const sourceOf = (track: Track) => {
  const station = radioUuidOf(track.path);
  if (station) return localUrl(`/radio/${encodeURIComponent(station)}`);

  if (isSourcePath(track.path))
    return localUrl(`/source/audio?${new URLSearchParams({ path: track.path, ...(track.codec ? { codec: track.codec } : {}), ...renewedOf(track.path) })}`);

  const remote = remoteKeyOf(track.path);
  if (remote !== undefined) return localUrl(`/remote/audio?t=${remote}`);

  // an address of the web is never loaded by the element itself: the path goes to the protocol, which decodes a file and gives nothing for it
  return fileAddress(track.path);
};

let connections = 0;

/** What an element is given to load. Chromium plays a stream that ended again from its cache, so each connection of a station has an address of its own. See docs/app/playback-failures.md */
export const loadAddressOf = (track: Track) => {
  if (radioUuidOf(track.path) === undefined) return sourceOf(track);

  connections += 1;
  return `${sourceOf(track)}?connection=${connections}`;
};

/** Whether a track ends and the next one can be loaded while it plays: a file or a track of a server, not a station or a track of a remote host */
export const isPreloadable = (track: Track | null): track is Track =>
  track !== null && radioUuidOf(track.path) === undefined && remoteKeyOf(track.path) === undefined;
