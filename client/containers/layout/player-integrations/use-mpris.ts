import { useEffect, useRef } from 'react';
import { getBackend } from '../../../backend/backend';
import { hasDesktopControls } from './desktop-controls';

interface MprisInfo {
  title: string;
  artist: string;
  album: string;
  cover: string | undefined;
  /** In seconds, 0 for a station, which has no position to seek to */
  duration: number;
}

interface MprisPlayback {
  isPlaying: boolean;
  currentTime: number;
}

/** Where the position is more than this far from where the playback would be, it was a seek */
const seekThreshold = 1.5;

// the channels are named after MPRIS, which came first; macOS and Windows take them too (docs/app/native-media-controls.md)

/** Sends what plays to the media controls of the desktop: the track, the cover, whether it plays and where it is */
export const useMpris = (info: MprisInfo | undefined, { isPlaying, currentTime }: MprisPlayback, nativeEngine: boolean) => {
  const enabled = hasDesktopControls(nativeEngine);
  const latest = useRef({ currentTime, at: Date.now(), isPlaying });

  const send = (seeked: boolean) => {
    latest.current = { currentTime, at: Date.now(), isPlaying };
    getBackend().send('MPRIS_STATE', {
      track: info && { title: info.title, artist: info.artist, album: info.album, duration: info.duration, coverUrl: undefined },
      playing: isPlaying,
      position: currentTime,
      seeked,
    });
  };

  // the engine turned off takes what was sent off the controls of the system again
  useEffect(() => {
    if (!enabled) return;

    return () => {
      getBackend().send('MPRIS_STATE', { track: undefined, playing: false, position: 0, seeked: false });
      getBackend().send('MPRIS_COVER', undefined);
    };
  }, [enabled]);

  useEffect(() => {
    if (enabled) send(false);
  }, [enabled, info?.title, info?.artist, info?.album, info?.duration, isPlaying]);

  useEffect(() => {
    if (!enabled || !info) return;

    const { currentTime: last, at, isPlaying: wasPlaying } = latest.current;
    const expected = last + (wasPlaying ? (Date.now() - at) / 1000 : 0);
    if (Math.abs(currentTime - expected) > seekThreshold) send(true);
  }, [currentTime]);

  useEffect(() => {
    if (!enabled) return;

    getBackend().send('MPRIS_COVER', undefined);
    if (!info?.cover) return;

    const controller = new AbortController();
    fetch(info.cover, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`The cover answered ${response.status}`);

        return response.blob();
      })
      .then(async (blob) => {
        if (!controller.signal.aborted) getBackend().send('MPRIS_COVER', { bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type });
      })
      .catch(() => undefined); // the controls show the track without a cover

    return () => controller.abort();
  }, [enabled, info?.cover]);
};

interface MprisCommands {
  play: () => void;
  pause: () => void;
  isPlaying: boolean;
  previousSong: () => void;
  nextSong: () => void;
  setCurrentTime: (currentTime: number) => void;
}

type MprisCommand = { name: 'play' | 'pause' | 'playPause' | 'stop' | 'next' | 'previous' } | { name: 'seekTo'; position: number };

/** Lets the buttons of the media controls and the media keys drive the player */
export const useMprisCommands = (commands: MprisCommands, nativeEngine: boolean) => {
  const enabled = hasDesktopControls(nativeEngine);
  const current = useRef(commands);
  const listening = useRef(false);
  current.current = commands;

  useEffect(() => {
    if (!enabled || listening.current) return;

    // the page has no way to take a listener off, so there is one for its life and it calls what the player has now
    listening.current = true;
    getBackend().on<MprisCommand>('MPRIS_COMMAND', (command) => {
      const { play, pause, isPlaying, previousSong, nextSong, setCurrentTime } = current.current;
      const actions = {
        play,
        pause,
        stop: pause,
        playPause: isPlaying ? pause : play,
        next: nextSong,
        previous: previousSong,
        seekTo: () => command.name === 'seekTo' && setCurrentTime(command.position),
      };

      actions[command.name]();
    });
  }, [enabled]);
};
