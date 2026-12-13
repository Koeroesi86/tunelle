import { useEffect, useRef } from 'react';
import type { Track } from '@shared/types/library';
import type { EnginePlayerCommand, EnginePlayerEvent } from '@shared/schemas/engine';
import { useLatest } from '../../../hooks/use-latest';
import { useUpdateEffect } from '../../../hooks/use-update-effect';
import { radioUuidOf } from '../../../domain/radio-track';
import { needsSeek } from '../../../audio/equalizer';
import type { setTransport } from '../../../audio/context';

interface EngineAudioComponentProps {
  currentSong: Track | null;
  isPlaying: boolean;
  /** The position of a track that is loaded paused, as a restored one is; undefined while it plays */
  pausedAt?: number;
  volume: number;
  trackEnded: () => void;
  stopPlaying: () => void;
  keepPosition: (currentTime: number) => void;
  send: (command: EnginePlayerCommand) => void;
  listen: (listener: ((event: EnginePlayerEvent) => void) | undefined) => void;
  setTransport: typeof setTransport;
}

/** After this many files in a row that cannot be played, the player stops instead of cycling through the whole queue */
const maxSkippedFiles = 10;

/** The player of the native engine in place of the audio elements: it sends the commands and follows the events. See docs/app/native-engine.md */
const EngineAudioComponent = (props: EngineAudioComponentProps) => {
  const { currentSong, isPlaying, pausedAt, volume, send, listen, setTransport } = props;
  const latest = useLatest(props);
  // false where the engine holds nothing that play would go on with: before a load, after the end of a track and after the engine exited
  const loaded = useRef(false);
  const position = useRef(0);
  const keptSecond = useRef<number | undefined>(undefined);
  const skipped = useRef(0);
  const notify = useRef<ReturnType<typeof setTransport> | undefined>(undefined);
  const isRadio = () => radioUuidOf(latest.current.currentSong?.path ?? '') !== undefined;

  const load = (from: number) => {
    const { currentSong: song, isPlaying: play, volume: value } = latest.current;
    position.current = from;
    keptSecond.current = undefined;
    // a paused station is not connected to, as play would continue with old audio
    loaded.current = !!song && (play || !isRadio());
    if (!song || !loaded.current) return send({ cmd: 'stop' });

    send({ cmd: 'load', path: song.path, play });
    // an engine that starts with this command is at full volume
    send({ cmd: 'volume', value });
    if (from && !isRadio()) send({ cmd: 'seek', seconds: from });
  };

  const fail = () => {
    loaded.current = false;
    notify.current?.failed();
  };

  const handlePosition = (seconds: number) => {
    position.current = seconds;
    notify.current?.time(seconds);
    if (isRadio() || Math.floor(seconds) === keptSecond.current) return;

    keptSecond.current = Math.floor(seconds);
    latest.current.keepPosition(seconds);
  };

  const handleEnded = () => {
    loaded.current = false;
    position.current = 0;
    // a station has no end: reconnecting it is not done yet
    if (!isRadio()) return latest.current.trackEnded();

    fail();
    latest.current.stopPlaying();
  };

  const handleLoadFailed = (path: string) => {
    if (path !== latest.current.currentSong?.path) return;

    fail();
    if (!latest.current.isPlaying) return;

    skipped.current += 1;
    if (skipped.current > maxSkippedFiles) return latest.current.stopPlaying();

    latest.current.trackEnded();
  };

  const handleEvent = (event: EnginePlayerEvent) => {
    switch (event.event) {
      case 'loaded':
        skipped.current = 0;
        return;
      case 'position':
        return handlePosition(event.seconds);
      case 'ended':
        return handleEnded();
      case 'loadFailed':
        return handleLoadFailed(event.path);
      case 'exited':
        fail();
        return latest.current.stopPlaying();
      case 'deviceLost':
        return latest.current.stopPlaying();
      case 'error':
        return console.warn('engine:', event.message);
      default:
    }
  };

  useEffect(() => {
    notify.current = setTransport({
      play: () => {
        send({ cmd: 'play' });
        notify.current?.playing(true);
      },
      pause: () => {
        send({ cmd: 'pause' });
        notify.current?.playing(false);
      },
      seek: (to) => {
        if (!isRadio() && needsSeek(position.current, to)) send({ cmd: 'seek', seconds: to });
        position.current = to;
      },
    });
    listen(handleEvent);
    return () => {
      listen(undefined);
      setTransport(undefined);
      send({ cmd: 'stop' });
    };
  }, []);

  useEffect(() => load(pausedAt ?? 0), [currentSong]);

  useUpdateEffect(() => send({ cmd: 'volume', value: volume }), [volume]);

  useUpdateEffect(() => {
    // a paused station lets go of its stream, so play connects to the live one
    if (!isPlaying && isRadio()) {
      loaded.current = false;
      return send({ cmd: 'stop' });
    }
    if (isPlaying && !loaded.current) load(position.current);
  }, [isPlaying]);

  return null;
};

export default EngineAudioComponent;
