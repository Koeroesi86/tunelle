import { useEffect, useRef, useState } from 'react';
import type { Track } from '@shared/types/library';
import type { LoudnessProgress } from '@shared/types/loudness';
import { useUpdateEffect } from '../../../hooks/use-update-effect';
import { radioUuidOf } from '../../../domain/radio-track';
import { loadAddressOf, renewAddress, sourceOf } from '../../../audio/track-source';
import { useGaplessAudio } from '../../../hooks/use-gapless-audio';
import type { ReadFormat } from '../../../hooks/use-track-loudness';
import { useTrackLoudness } from '../../../hooks/use-track-loudness';
import { liveEdgeTarget } from '../../../audio/gapless';
import { normalizationGain } from '../../../audio/loudness';
import type { NormalizationMode } from '../../../audio/loudness';
import type { ContextResume } from '../../../audio/context';
import { resolveOutputId } from '../../../audio/output-device';
import type { OutputDevice } from '../../../audio/output-device';

interface AudioComponentProps {
  /** The loudness the library holds of a track, which the lists do not carry */
  readFormat: ReadFormat;
  currentSong: Track | null;
  isPlaying: boolean;
  /** The position of a track that is loaded paused, as a restored one is; undefined while it plays */
  pausedAt?: number;
  volume: number;
  normalization: NormalizationMode;
  /** The output device picked in the settings, undefined is the system default */
  outputDevice: OutputDevice | undefined;
  /** The outputs that are there */
  devices: OutputDevice[];
  /** The track that follows the current one, the second element loads it while the current one plays */
  upNext: Track | null;
  /** The file whose data was last found to end before its length says so */
  cutShort?: { path: string };
  /** How far the measurement of the loudness is: it changes when a track was measured, which may be the one that plays */
  loudnessStatus?: LoudnessProgress;
  trackEnded: () => void;
  /** Stops the player, as too many files in a row could not be played */
  stopPlaying: () => void;
  keepPosition: (currentTime: number) => void;
  connectNode: (node: HTMLAudioElement | null) => void;
  connectStandbyNode: (node: HTMLAudioElement | null) => void;
  activateNode: (node: HTMLAudioElement) => void;
  setNormalization: (node: HTMLAudioElement, factor: number) => void;
  setOutputDevice: (id: string) => Promise<void>;
  /** Called when the audio context is replaced by one at the rate of another device: the elements belong to the old context and are made again */
  addOutputChangeListener: (listener: (resume: ContextResume) => void) => void;
  removeOutputChangeListener: (listener: (resume: ContextResume) => void) => void;
}

/** After this many files in a row that cannot be played, the player stops instead of cycling through the whole queue */
const maxSkippedFiles = 10;
const maxReconnectDelay = 30_000;
const reconnectDelay = (attempt: number) => Math.min(1000 * 2 ** attempt, maxReconnectDelay);
/** A station that plays this long without a break is healthy again: one that drops sooner keeps its growing pause, as a reconnect replays the burst it sends on connect */
const stableAfter = 20_000;
/** A station that sends nothing for this long, with its connection still open, is asked again */
const stallTimeout = 15_000;

const elementIndexes = [0, 1];

const AudioComponent = ({
  currentSong,
  isPlaying,
  pausedAt,
  volume,
  normalization,
  outputDevice,
  devices,
  upNext,
  cutShort,
  loudnessStatus,
  readFormat,
  trackEnded,
  stopPlaying,
  keepPosition,
  connectNode,
  connectStandbyNode,
  activateNode,
  setNormalization,
  setOutputDevice,
  addOutputChangeListener,
  removeOutputChangeListener,
}: AudioComponentProps) => {
  // changes with every audio context, as an element can be wrapped by one context only
  const [generation, setGeneration] = useState(0);
  const resume = useRef<ContextResume | undefined>(undefined);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const attempts = useRef(0);
  const playingSince = useRef<number | undefined>(undefined);
  const stallTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const skipped = useRef(0);
  // whether the current file was loaded once more after an error
  const reloaded = useRef(false);
  const ended = useRef(false);
  const keptSecond = useRef<number | undefined>(undefined);
  const isRadio = currentSong !== null && radioUuidOf(currentSong.path) !== undefined;
  const shouldReconnect = isRadio && isPlaying;

  const stopStallWatch = () => {
    clearTimeout(stallTimer.current);
    stallTimer.current = undefined;
  };

  const stopReconnecting = () => {
    clearTimeout(reconnectTimer.current);
    reconnectTimer.current = undefined;
    stopStallWatch();
  };

  // a station has no end: when its stream stops, the same address is asked again, with a growing pause between the attempts
  const reconnect = () => {
    if (!shouldReconnect || reconnectTimer.current) return;

    if (playingSince.current !== undefined && Date.now() - playingSince.current >= stableAfter) attempts.current = 0;
    playingSince.current = undefined;
    stopStallWatch();
    reconnectTimer.current = setTimeout(() => {
      reconnectTimer.current = undefined;
      attempts.current += 1;
      const node = gapless.activeElement();
      if (!node || !currentSong) return;

      node.src = loadAddressOf(currentSong);
      node.play().catch((err) => console.error(err));
    }, reconnectDelay(attempts.current));
  };

  // seeking to the end again and again, as dragging the slider does, ends the track again and again, and each end is a step in the queue
  const stepOn = () => {
    if (isRadio) return reconnect();
    if (ended.current) return;

    ended.current = true;
    reloaded.current = false;
    trackEnded();
  };

  const gapless = useGaplessAudio({
    currentSong,
    upNext,
    activateNode,
    onEnded: stepOn,
    onHandoff: () => {
      ended.current = false;
      trackEnded();
    },
  });

  // a file that cannot be played, such as one on a drive that is not there, is passed over for the next one
  const skipUnplayable = () => {
    skipped.current += 1;
    if (skipped.current > maxSkippedFiles) return stopPlaying();

    trackEnded();
  };

  // a stream can break midway, as a decode that fails does: the file is loaded once more where it was, before it is passed over
  const loadAgain = (song: Track) => {
    reloaded.current = true;
    gapless.cancelHandoff();
    const position = gapless.activeElement()?.currentTime ?? 0;
    const node = gapless.load(sourceOf(song));
    if (!node) return;

    node.currentTime = position;
    if (isPlaying) node.play().catch((err) => console.error(err));
  };

  const handleError = (index: number) => {
    if (!gapless.handleError(index)) return;
    if (isRadio) return reconnect();
    if (!currentSong) return;
    if (!reloaded.current) return loadAgain(currentSong);
    if (isPlaying) skipUnplayable();
  };

  // an element would wait for the missing end of the file: loaded again, it gets the length that the file has, and plays on. See docs/app/playback-failures.md
  useUpdateEffect(() => {
    if (!cutShort) return;

    renewAddress(cutShort.path);
    if (currentSong?.path === cutShort.path) loadAgain(currentSong);
    // the element that waits loads the track that follows again when this renewed its address
    gapless.preloadNext();
  }, [cutShort]);

  const handlePlaying = (index: number) => {
    if (!gapless.handlePlaying(index)) return;

    stopStallWatch();
    playingSince.current ??= Date.now();
    skipped.current = 0;
    if (!isRadio) attempts.current = 0;
  };

  // a station whose connection stays open but sends nothing never ends or fails, so it is asked again after a while
  const handleStall = (index: number) => {
    if (!isRadio || !gapless.isActive(index) || stallTimer.current) return;

    stallTimer.current = setTimeout(() => {
      stallTimer.current = undefined;
      const node = gapless.activeElement();
      if (node && node.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) reconnect();
    }, stallTimeout);
  };

  // a station that is read slower than it sends (a throttled window, a stall) plays old audio, so it continues with the newest audio it holds
  const catchUpToLive = (node: HTMLAudioElement) => {
    if (!isRadio || node.paused || !node.buffered.length) return;

    const target = liveEdgeTarget(node.buffered.end(node.buffered.length - 1), node.currentTime);
    if (target !== undefined) node.currentTime = target;
  };

  // once a second, also in a hidden window, where the time of the controls stands still. See docs/app/system-events.md
  const keepElementPosition = (node: HTMLAudioElement) => {
    const second = Math.floor(node.currentTime);
    if (isRadio || second === keptSecond.current) return;

    keptSecond.current = second;
    keepPosition(node.currentTime);
  };

  // a paused station is not connected to, as play would continue with old audio
  const addressToLoad = (song: Track | null, playing: boolean) => (song && (playing || !radioUuidOf(song.path)) ? loadAddressOf(song) : '');

  useEffect(() => stopReconnecting, []);

  useEffect(() => {
    skipped.current = 0;
    if (!isPlaying) stopReconnecting();
  }, [isPlaying]);

  useEffect(() => {
    const listener = (next: ContextResume) => {
      resume.current = next;
      gapless.reset();
      setGeneration((previous) => previous + 1);
    };
    addOutputChangeListener(listener);
    return () => removeOutputChangeListener(listener);
  }, []);

  useEffect(() => gapless.setVolume(volume), [volume, generation]);

  // the saved device is looked for again as devices come and go, so an unplugged one gives the default and a plugged in one takes the sound back
  useEffect(() => {
    setOutputDevice(resolveOutputId(outputDevice, devices)).catch((err) => console.error(err));
  }, [outputDevice, devices]);

  // the elements live as long as the audio context; the ones of a new context continue where the old ones were, a station where it is live
  useEffect(() => {
    connectNode(gapless.elements.current[0]);
    connectStandbyNode(gapless.elements.current[1]);
    // also on a mount with a track already there, as when the native engine is switched off
    const pending = resume.current ?? (generation === 0 && currentSong ? { position: pausedAt ?? 0, wasPlaying: isPlaying } : undefined);
    resume.current = undefined;
    const node = pending && currentSong ? gapless.load(addressToLoad(currentSong, pending.wasPlaying)) : undefined;
    if (!pending || !node) return;

    if (!isRadio) node.currentTime = pending.position;
    if (pending.wasPlaying) node.play().catch((err) => console.error(err));
  }, [generation]);

  // the play command can arrive before the source is set, so a new source starts here; a restored track stays paused
  useUpdateEffect(() => {
    stopReconnecting();
    attempts.current = 0;
    ended.current = false;
    reloaded.current = false;
    keptSecond.current = undefined;
    const source = addressToLoad(currentSong, isPlaying);
    if (gapless.changeTrack(source, isPlaying)) return;

    const node = gapless.load(source);
    if (!node || !currentSong) return;

    // the seek of the controls comes before the source, and is dropped. See docs/app/audio-context.md
    if (!isRadio && pausedAt) node.currentTime = pausedAt;
    if (isPlaying) node.play().catch((err) => console.error(err));
  }, [currentSong]);

  useEffect(gapless.preloadNext, [currentSong, upNext, generation]);

  // a paused station keeps its connection open and buffers, so play would continue with old audio: a pause lets go of the stream and play connects to the live one
  useUpdateEffect(() => {
    if (!isRadio || !currentSong) return;
    if (!isPlaying) return gapless.release();
    if (gapless.holdsSource()) return;

    gapless
      .load(loadAddressOf(currentSong))
      ?.play()
      .catch((err) => console.error(err));
  }, [isPlaying]);

  const withLoudness = useTrackLoudness([currentSong, upNext], readFormat, loudnessStatus);

  // each element is levelled for the track it holds, the one that loads the next track too, so the hand-off needs no change; a station has no tags and plays as it is
  useEffect(
    () =>
      gapless.elements.current.forEach((node, index) => {
        const source = gapless.loadedSource(index);
        const track = [currentSong, upNext].find((candidate) => candidate && source !== undefined && sourceOf(candidate) === source);
        if (node) setNormalization(node, normalizationGain(withLoudness(track ?? undefined), normalization));
      }),
    [currentSong, upNext, normalization, withLoudness, generation]
  );

  return (
    <>
      {elementIndexes.map((index) => (
        // eslint-disable-next-line jsx-a11y/media-has-caption -- the player plays music and radio, which have no captions
        <audio
          key={`${generation}-${index}`}
          style={{ display: 'none' }}
          ref={gapless.register(index)}
          crossOrigin="anonymous"
          preload="auto"
          onEnded={() => gapless.handleEnded(index)}
          onPlay={() => {
            if (gapless.isActive(index)) ended.current = false;
          }}
          onPause={(event) => gapless.handlePause(index, event)}
          onError={() => handleError(index)}
          onPlaying={() => handlePlaying(index)}
          onWaiting={() => {
            gapless.handleWaiting(index);
            handleStall(index);
          }}
          onTimeUpdate={(event) => {
            gapless.handleTimeUpdate(index);
            if (!gapless.isActive(index)) return;

            catchUpToLive(event.currentTarget);
            keepElementPosition(event.currentTarget);
          }}
        />
      ))}
    </>
  );
};

export default AudioComponent;
