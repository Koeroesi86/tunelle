import { useEffect, useRef, useState } from 'react';
import type { Track } from '@shared/types/library';
import type { LoudnessProgress } from '@shared/types/loudness';
import type { EnginePlayerCommand, EnginePlayerEvent } from '@shared/schemas/engine';
import { useLatest } from '../../../hooks/use-latest';
import { useUpdateEffect } from '../../../hooks/use-update-effect';
import { radioUuidOf } from '../../../domain/radio-track';
import { bandType, needsSeek } from '../../../audio/equalizer';
import { equalizerBands } from '../../../constants/equalizer';
import { reconnectDelay, stableAfter } from '../../../audio/reconnect';
import { createEngineSpectrum } from '../../../audio/engine-spectrum';
import { normalizationGain } from '../../../audio/loudness';
import type { NormalizationMode } from '../../../audio/loudness';
import type { ReadFormat } from '../../../hooks/use-track-loudness';
import { useTrackLoudness } from '../../../hooks/use-track-loudness';
import type { setTransport } from '../../../audio/context';
import { resolveOutputId } from '../../../audio/output-device';
import type { OutputDevice } from '../../../audio/output-device';

interface EngineAudioComponentProps {
  currentSong: Track | null;
  isPlaying: boolean;
  /** The position of a track that is loaded paused, as a restored one is; undefined while it plays */
  pausedAt?: number;
  volume: number;
  /** Full volume, no gain and a flat equalizer, whatever is stored */
  bitPerfect: boolean;
  /** The gains of the equalizer in dB, by band */
  equalizer: number[];
  normalization: NormalizationMode;
  /** The device picked in the settings, undefined follows the system default */
  outputDevice: OutputDevice | undefined;
  /** The output devices of the engine, empty until it has said them */
  devices: OutputDevice[];
  setOutputDevices: (devices: OutputDevice[]) => void;
  /** The track that follows the current one, which the engine takes over to without a gap */
  upNext: Track | null;
  readFormat: ReadFormat;
  loudnessStatus?: LoudnessProgress;
  trackEnded: () => void;
  stopPlaying: () => void;
  keepPosition: (currentTime: number) => void;
  send: (command: EnginePlayerCommand) => void;
  listen: (listener: ((event: EnginePlayerEvent) => void) | undefined) => void;
  setTransport: typeof setTransport;
}

/** After this many files in a row that cannot be played, the player stops instead of cycling through the whole queue */
const maxSkippedFiles = 10;

const flat: number[] = [];

const bandsOf = (gains: number[]) => equalizerBands.map(({ frequency }, index) => ({ type: bandType(index), frequency, gain: gains[index] ?? 0 }));

/** The player of the native engine in place of the audio elements: it sends the commands and follows the events. See docs/app/native-engine.md */
const EngineAudioComponent = (props: EngineAudioComponentProps) => {
  const { currentSong, isPlaying, bitPerfect, normalization, outputDevice, devices, upNext, readFormat, loudnessStatus, send, listen, setTransport } = props;
  // what the engine gets, which is not what is stored while the output is bit-perfect
  const volume = bitPerfect ? 1 : props.volume;
  const equalizer = bitPerfect ? flat : props.equalizer;
  const withLoudness = useTrackLoudness([currentSong, upNext], readFormat, loudnessStatus);
  const gainOf = (track: Track | null) => (bitPerfect ? 1 : normalizationGain(withLoudness(track ?? undefined), normalization));
  const gain = gainOf(currentSong);
  const nextGain = gainOf(upNext);
  const latest = useLatest({ ...props, volume, equalizer, gain, nextGain });
  // false where the engine holds nothing that play would go on with: before a load, after the end of a track and after the engine exited
  const loaded = useRef(false);
  const position = useRef(0);
  const keptSecond = useRef<number | undefined>(undefined);
  const skipped = useRef(0);
  // what the engine has queued, and what took over while the state still holds the track before it
  const queued = useRef<{ path: string; gain: number } | undefined>(undefined);
  const advanced = useRef<string | undefined>(undefined);
  const notify = useRef<ReturnType<typeof setTransport> | undefined>(undefined);
  // the device the engine plays on, '' is the default one, which it starts on
  const outputId = useRef('');
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const attempts = useRef(0);
  const playingSince = useRef<number | undefined>(undefined);
  const [spectrum] = useState(() => createEngineSpectrum(() => send({ cmd: 'spectrum' })));
  const isRadio = () => radioUuidOf(latest.current.currentSong?.path ?? '') !== undefined;

  // a station has no end, so nothing follows it and it follows nothing
  const queueNext = () => {
    const { upNext: next, nextGain: factor } = latest.current;
    if (!loaded.current) return;

    const path = next && !isRadio() && radioUuidOf(next.path) === undefined ? next.path : undefined;
    if (path === queued.current?.path && (path === undefined || factor === queued.current?.gain)) return;

    queued.current = path === undefined ? undefined : { path, gain: factor };
    send(path === undefined ? { cmd: 'unqueue' } : { cmd: 'queue', path, gain: factor });
  };

  // only a change is sent, as the engine opens the device again for each one
  const selectDevice = () => {
    const id = resolveOutputId(latest.current.outputDevice, latest.current.devices);
    if (id === outputId.current) return;

    outputId.current = id;
    send(id ? { cmd: 'device', id } : { cmd: 'device' });
  };

  // the engine plays the track already, so the state only catches up; anything else is loaded
  const changeTrack = () => {
    const taken = advanced.current;
    advanced.current = undefined;
    if (taken === undefined || taken !== latest.current.currentSong?.path) return load(latest.current.pausedAt ?? 0);

    keptSecond.current = undefined;
    queueNext();
  };

  const stopReconnecting = () => {
    clearTimeout(reconnectTimer.current);
    reconnectTimer.current = undefined;
  };

  // a station has no end: when its stream stops, it is loaded again, with a growing pause between the attempts
  const reconnect = () => {
    loaded.current = false;
    if (!latest.current.isPlaying || reconnectTimer.current) return;

    if (playingSince.current !== undefined && Date.now() - playingSince.current >= stableAfter) attempts.current = 0;
    playingSince.current = undefined;
    reconnectTimer.current = setTimeout(() => {
      reconnectTimer.current = undefined;
      attempts.current += 1;
      load(0);
    }, reconnectDelay(attempts.current));
  };

  const load = (from: number) => {
    stopReconnecting();
    const { currentSong: song, isPlaying: play, volume: value } = latest.current;
    position.current = from;
    keptSecond.current = undefined;
    // a paused station is not connected to, as play would continue with old audio
    loaded.current = !!song && (play || !isRadio());
    queued.current = undefined;
    advanced.current = undefined;
    if (!song || !loaded.current) return send({ cmd: 'stop' });

    selectDevice();
    // before the load, so the output is opened with it
    send({ cmd: 'matchRate', on: latest.current.bitPerfect });
    send({ cmd: 'load', path: song.path, play });
    // an engine that starts with this command is at full volume, with no gain and a flat equalizer
    send({ cmd: 'volume', value });
    send({ cmd: 'gain', value: latest.current.gain });
    send({ cmd: 'equalizer', bands: bandsOf(latest.current.equalizer) });
    if (from && !isRadio()) send({ cmd: 'seek', seconds: from });
    queueNext();
  };

  const fail = () => {
    loaded.current = false;
    notify.current?.failed();
  };

  const handlePosition = (seconds: number) => {
    position.current = seconds;
    notify.current?.time(seconds);
    if (isRadio()) playingSince.current ??= Date.now();
    else attempts.current = 0;
    if (isRadio() || Math.floor(seconds) === keptSecond.current) return;

    keptSecond.current = Math.floor(seconds);
    latest.current.keepPosition(seconds);
  };

  const handleEnded = () => {
    loaded.current = false;
    position.current = 0;
    if (isRadio()) return reconnect();

    latest.current.trackEnded();
  };

  const handleLoadFailed = (path: string) => {
    if (path !== latest.current.currentSong?.path) return;
    if (isRadio()) return reconnect();

    fail();
    if (!latest.current.isPlaying) return;

    skipped.current += 1;
    if (skipped.current > maxSkippedFiles) return latest.current.stopPlaying();

    latest.current.trackEnded();
  };

  const handleError = (message: string) => {
    console.warn('engine:', message);
    // a stream that stops before its header is complete gives no `ended`
    if (isRadio() && message.startsWith(`cannot load ${latest.current.currentSong?.path}:`)) reconnect();
  };

  const handleAdvanced = () => {
    advanced.current = queued.current?.path;
    queued.current = undefined;
    skipped.current = 0;
    latest.current.trackEnded();
  };

  const handleEvent = (event: EnginePlayerEvent) => {
    switch (event.event) {
      case 'loaded':
        skipped.current = 0;
        return;
      case 'position':
        return handlePosition(event.seconds);
      case 'advanced':
        return handleAdvanced();
      case 'ended':
        return handleEnded();
      case 'loadFailed':
        return handleLoadFailed(event.path);
      case 'exited':
        fail();
        outputId.current = '';
        return latest.current.stopPlaying();
      case 'spectrum':
        return spectrum.receive(event.bins);
      case 'devices':
        return latest.current.setOutputDevices(event.devices);
      case 'deviceLost':
        // a list without the lost device moves the engine to the default one
        send({ cmd: 'devices' });
        return latest.current.stopPlaying();
      case 'error':
        return handleError(event.message);
      default:
    }
  };

  useEffect(() => {
    notify.current = setTransport({
      analyser: spectrum.analyser,
      play: () => {
        send({ cmd: 'play' });
        notify.current?.playing(true);
      },
      pause: () => {
        send({ cmd: 'pause' });
        notify.current?.playing(false);
      },
      seek: (to) => {
        // the start of the track that took over is no seek in it
        if (advanced.current !== undefined) return;

        if (!isRadio() && needsSeek(position.current, to)) send({ cmd: 'seek', seconds: to });
        position.current = to;
      },
    });
    listen(handleEvent);
    send({ cmd: 'devices' });
    return () => {
      stopReconnecting();
      listen(undefined);
      setTransport(undefined);
      send({ cmd: 'stop' });
    };
  }, []);

  // without a list there is nothing to find the saved device in, which is not the same as it being gone
  useEffect(() => {
    if (devices.length) selectDevice();
  }, [outputDevice, devices]);

  useEffect(changeTrack, [currentSong]);

  useEffect(queueNext, [upNext?.path, nextGain]);

  useUpdateEffect(() => send({ cmd: 'matchRate', on: bitPerfect }), [bitPerfect]);

  useUpdateEffect(() => send({ cmd: 'volume', value: volume }), [volume]);

  useUpdateEffect(() => send({ cmd: 'gain', value: gain }), [gain]);

  useUpdateEffect(() => send({ cmd: 'equalizer', bands: bandsOf(equalizer) }), [equalizer]);

  useUpdateEffect(() => {
    // a paused station lets go of its stream, so play connects to the live one
    if (!isPlaying && isRadio()) {
      stopReconnecting();
      loaded.current = false;
      return send({ cmd: 'stop' });
    }
    if (isPlaying && !loaded.current) load(position.current);
  }, [isPlaying]);

  return null;
};

export default EngineAudioComponent;
