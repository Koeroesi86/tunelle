import { join } from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import type { MprisCommand, MprisService, MprisState } from '../mpris/mpris';

// See docs/app/native-media-controls.md
const eventSchema = z.discriminatedUnion('name', [
  z.object({ name: z.enum(['play', 'pause', 'playPause', 'stop', 'next', 'previous']) }),
  z.object({ name: z.literal('seekTo'), position: z.number().nonnegative() }),
]);

/** What the addon of native/media-controls shows */
interface NativeState {
  title: string;
  artist: string;
  album: string;
  duration: number;
  coverUrl: string | undefined;
  playing: boolean;
  position: number;
}

const isFunction = (value: unknown) => typeof value === 'function';

const addonSchema = z.object({
  start: z.custom<(window: Buffer | undefined, onEvent: (event: unknown) => void) => void>(isFunction),
  update: z.custom<(state: NativeState) => void>(isFunction),
  close: z.custom<() => void>(isFunction),
});

const addonPath = () => process.env.TUNELLE_MEDIA_CONTROLS ?? join(process.resourcesPath, 'media-controls', 'media-controls.node');

const loadAddon = () => {
  const loaded = { exports: {} };
  process.dlopen(loaded, addonPath());

  return addonSchema.parse(loaded.exports);
};

// Windows takes the path after file:// as it is, so it must not be the path of a URL
const coverOf = (url: string | undefined) => (url && process.platform === 'win32' ? `file://${fileURLToPath(url)}` : url);

const report = (error: unknown) => console.error('The media controls of the system failed', error);

const attempt = (action: () => void) => {
  try {
    action();
  } catch (error) {
    report(error);
  }
};

/** The media controls of macOS and Windows: they are there while there is a track, and a failure is logged and leaves the app without them */
export const createMediaControls = (windowHandle: () => Buffer | undefined, onCommand: (command: MprisCommand) => void): MprisService => {
  let addon: z.infer<typeof addonSchema> | undefined;
  let started = false;
  let failed = false;

  const onEvent = (event: unknown) => {
    const command = eventSchema.safeParse(event);
    if (!command.success) return report(command.error);

    onCommand(command.data);
  };

  // one try only: an addon that does not load or start does not do so for the next track either
  const start = () => {
    if (started || failed) return;

    try {
      addon ??= loadAddon();
      addon.start(windowHandle(), onEvent);
      started = true;
    } catch (error) {
      failed = true;
      report(error);
    }
  };

  const close = () => {
    if (!started) return;

    started = false;
    attempt(() => addon?.close());
  };

  const update = ({ track, playing, position }: MprisState) => {
    if (!track) return close();

    start();
    if (!started) return;

    const { title, artist, album, duration, coverUrl } = track;
    attempt(() => addon?.update({ title, artist, album, duration, coverUrl: coverOf(coverUrl), playing, position }));
  };

  return { update, close };
};
