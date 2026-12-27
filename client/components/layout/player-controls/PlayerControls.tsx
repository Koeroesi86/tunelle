import { useEffect, useRef, useState } from 'react';
import type { ReactNode, WheelEvent } from 'react';
import classNames from 'classnames';
import {
  FiBarChart2 as EQIcon,
  FiVolumeX as VolumeOffIcon,
  FiVolume1 as VolumeLowIcon,
  FiVolume2 as VolumeHighIcon,
  FiSkipForward as ForwardIcon,
  FiSkipBack as BackIcon,
  FiShuffle as ShuffleIcon,
  FiRepeat as RepeatIcon,
} from 'react-icons/fi';
import { MdPlayArrow as PlayIcon, MdPause as PauseIcon } from 'react-icons/md';
import Slider from '../../ui/slider/Slider';
import type { Track } from '@shared/types/library';
import { toNowPlaying } from '../../../domain/now-playing';
import { radioUuidOf } from '../../../domain/radio-track';
import { useRemoteFollow } from '../../../hooks/use-remote-follow';
import type { NowPlaying } from '@shared/schemas/now-playing';
import { usePlayerShortcuts } from '../../../hooks/use-player-shortcuts';
import { useAudioListener } from '../../../hooks/use-audio-listener';
import { useUpdateEffect } from '../../../hooks/use-update-effect';
import { useTranslation } from '../../../i18n';
import style from './PlayerControls.scss';
import LiveShimmer from '../../ui/live-shimmer';
import AudioFormatBadge from '../../ui/audio-format-badge';
import Time from '../../ui/time';
import CoverFade from '../../ui/cover-fade';
import { useResolveUrl } from '../../../hooks/use-resolve-url';

interface PlayerControlsProps {
  currentSong: Track | null;
  /** What the host that this app listens to plays, undefined while it does not listen */
  hostNowPlaying?: NowPlaying;
  /** The name or address of the host that this app listens to, undefined while it does not listen */
  hostName?: string;
  upNext: Track | null;
  followTrack: (track: Track) => void;
  leaveRemoteHost: () => void;
  streamTitle: string | null;
  streamError?: string | null;
  streamArt: string | null;
  currentTime: number;
  volume: number;
  /** The output is bit-perfect, so the volume does not reach it */
  volumeLocked: boolean;
  shuffle: boolean;
  repeat: boolean;
  isPlaying: boolean;
  addPlayStatusListener: (listener: (isPlaying: boolean) => void) => void;
  addPlayFailureListener: (listener: (value: undefined) => void) => void;
  addTimeChangeListener: (listener: (currentTime: number) => void) => void;
  seek: (to: number) => void;
  play: () => void;
  pause: () => void;
  setCurrentTime: (currentTime: number) => void;
  setPlaying: (isPlaying: boolean) => void;
  setVolume: (volume: number | string) => void;
  openEqualizer: () => void;
  /** The track area opens the page of what plays, which is the way to the full view from the mini player of the compact size */
  openNowPlaying: () => void;
  toggleRepeat: () => void;
  toggleShuffle: () => void;
  nextSong: () => void;
  previousSong: () => void;
}

/** The target of the skip link of the window */
export const playerId = 'player-controls';

/** To the hundredth, which is as often as the time of the store has to follow the audio */
const round = (number: number) => Math.floor(number * 100);

const percent = (volume: number) => `${Math.round(volume * 100)}%`;

const decibels = (volume: number) => (volume > 0 ? `${(20 * Math.log10(volume)).toFixed(1)} dB` : '−∞ dB');

/** A notch of a mouse wheel is a delta of about 100, which is 5% of the volume; a touchpad sends many small ones */
const wheelDeltaPerVolume = 2000;

const speakerIcon = (volume: number) => {
  if (volume <= 0) return VolumeOffIcon;
  return volume <= 0.5 ? VolumeLowIcon : VolumeHighIcon;
};

const formatClock = (seconds: number) => {
  const total = Math.max(0, Math.floor(seconds) || 0);
  return [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60].map((part) => `${part}`.padStart(2, '0')).join(':');
};

interface IconButtonProps {
  label: string;
  className?: string;
  onClick: () => void;
  children: ReactNode;
}

const IconButton = ({ label, className = style.icon, onClick, children }: IconButtonProps) => (
  <button type="button" className={className} onClick={onClick} title={label} aria-label={label}>
    {children}
  </button>
);

const TrackDetails = ({
  currentSong,
  streamTitle,
  streamArt,
  streamError,
  openNowPlaying,
}: Pick<PlayerControlsProps, 'currentSong' | 'streamTitle' | 'streamArt' | 'streamError' | 'openNowPlaying'>) => {
  const { t } = useTranslation();
  const shown = currentSong ? toNowPlaying(currentSong, streamTitle, streamArt) : undefined;
  const resolveUrl = useResolveUrl();

  return (
    <button type="button" className={style.meta} title={t('player.openNowPlaying')} onClick={openNowPlaying}>
      <span className={style.visuallyHidden}>{t('player.openNowPlaying')}</span>
      <CoverFade className={style.picture} src={shown?.cover && resolveUrl(shown.cover)} />
      <div className={style.details}>
        <div className={style.title}>{shown ? shown.track.title : t('player.none')}</div>
        <div className={style.album}>{shown ? shown.track.album : t('player.none')}</div>
        <div className={style.artist}>{shown ? shown.track.artist : t('player.none')}</div>
        {streamError && <div className={style.error}>{t('player.streamFailed', { error: streamError })}</div>}
        {shown && (
          <div className={style.format}>
            <AudioFormatBadge track={shown.track} />
          </div>
        )}
      </div>
    </button>
  );
};

type TransportButtonsProps = Pick<
  PlayerControlsProps,
  'currentSong' | 'isPlaying' | 'shuffle' | 'repeat' | 'play' | 'pause' | 'previousSong' | 'nextSong' | 'toggleShuffle' | 'toggleRepeat'
>;

const TransportButtons = ({
  currentSong,
  isPlaying,
  shuffle,
  repeat,
  play,
  pause,
  previousSong,
  nextSong,
  toggleShuffle,
  toggleRepeat,
}: TransportButtonsProps) => {
  const { t } = useTranslation();

  return (
    <div className={style.mainControlButtons}>
      <button
        type="button"
        className={classNames(style.controlButton, style.secondary, { [style.active]: shuffle })}
        onClick={toggleShuffle}
        title={t('player.shuffle')}
        aria-label={t('player.shuffle')}
        aria-pressed={shuffle}
      >
        <ShuffleIcon size={'12px'} aria-hidden="true" />
      </button>
      <button type="button" className={style.controlButton} onClick={previousSong} title={t('player.previous')} aria-label={t('player.previous')}>
        <BackIcon size={'16px'} aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={isPlaying ? pause : play}
        className={style.playToggleButton}
        disabled={!currentSong}
        title={isPlaying ? t('player.pause') : t('player.play')}
        aria-label={isPlaying ? t('player.pause') : t('player.play')}
      >
        {isPlaying ? <PauseIcon size={'22px'} aria-hidden="true" /> : <PlayIcon size={'22px'} aria-hidden="true" />}
      </button>
      <button type="button" className={style.controlButton} onClick={nextSong} title={t('player.next')} aria-label={t('player.next')}>
        <ForwardIcon size={'16px'} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={classNames(style.controlButton, style.secondary, { [style.active]: repeat })}
        onClick={toggleRepeat}
        title={t('player.repeat')}
        aria-label={t('player.repeat')}
        aria-pressed={repeat}
      >
        <RepeatIcon size={'12px'} aria-hidden="true" />
      </button>
    </div>
  );
};

/** A station has no position to seek to: the label and the time listened keep the row of the seek bar, the shimmer takes its place */
const LiveRow = ({ isPlaying, currentTime }: Pick<PlayerControlsProps, 'isPlaying' | 'currentTime'>) => {
  const { t } = useTranslation();

  return (
    <div className={classNames(style.live, { [style.playing]: isPlaying })}>
      <span className={style.liveLabel}>
        <i className={style.liveDot} aria-hidden="true" />
        {t('player.live')}
      </span>
      <div className={style.progress}>
        <LiveShimmer isPlaying={isPlaying} />
      </div>
      <span className={classNames(style.time, style.total)}>
        <Time seconds={currentTime} />
      </span>
    </div>
  );
};

const SeekBar = ({ currentSong, currentTime, setCurrentTime }: Pick<PlayerControlsProps, 'currentSong' | 'currentTime' | 'setCurrentTime'>) => {
  const { t } = useTranslation();
  const duration = currentSong?.duration ?? 0;

  return (
    <div className={style.seek}>
      <span className={style.time}>
        <Time seconds={currentTime} />
      </span>
      <div className={style.progress}>
        <Slider
          min={0}
          max={duration}
          step={0.0001}
          value={currentTime}
          label={t('player.seek')}
          valueText={`${formatClock(currentTime)} / ${formatClock(duration)}`}
          onInput={(e) => setCurrentTime(parseFloat(e.currentTarget.value))}
        />
      </div>
      <span className={classNames(style.time, style.total)}>
        <Time seconds={currentSong ? currentSong.duration : 0} />
      </span>
    </div>
  );
};

const VolumeControls = ({
  volume,
  volumeLocked,
  setVolume,
  openEqualizer,
}: Pick<PlayerControlsProps, 'volume' | 'volumeLocked' | 'setVolume' | 'openEqualizer'>) => {
  const { t } = useTranslation();
  const volumeBeforeMute = useRef(0.5);

  const SpeakerIcon = speakerIcon(volume);

  const toggleMute = () => {
    if (volume > 0) volumeBeforeMute.current = volume;
    setVolume(volume > 0 ? 0 : volumeBeforeMute.current);
  };

  const scroll = (event: WheelEvent) => {
    if (volumeLocked) return;
    setVolume(Math.min(1, Math.max(0, volume - event.deltaY / wheelDeltaPerVolume)));
  };

  return (
    <div className={style.volume}>
      <IconButton label={t('player.equalizer')} onClick={openEqualizer}>
        <EQIcon size={'16px'} aria-hidden="true" />
      </IconButton>
      <fieldset className={style.level} disabled={volumeLocked} title={volumeLocked ? t('engine.bitPerfectLocked') : undefined} onWheel={scroll}>
        <IconButton label={volume > 0 ? t('player.mute') : t('player.unmute')} onClick={toggleMute}>
          <SpeakerIcon size={'16px'} aria-hidden="true" />
        </IconButton>
        <div className={style.slider}>
          <Slider
            min={0}
            max={1}
            step={0.01}
            value={volume}
            label={t('player.volume')}
            valueText={percent(volume)}
            tooltip={percent(volume)}
            onInput={(e) => setVolume(e.currentTarget.value)}
          />
        </div>
        {/* what reaches the output, which the volume does not while it is bit-perfect */}
        <span className={style.decibels}>{decibels(volumeLocked ? 1 : volume)}</span>
      </fieldset>
    </div>
  );
};

const Following = ({ hostName, leave }: { hostName: string; leave: () => void }) => {
  const { t } = useTranslation();

  return (
    <div className={style.following}>
      <span className={style.followingName} title={hostName}>
        {t('player.following', { host: hostName })}
      </span>
      <button type="button" className={style.followingLeave} onClick={leave}>
        {t('remote.listen.leave')}
      </button>
    </div>
  );
};

const PlayerControls = (props: PlayerControlsProps) => {
  const {
    currentSong,
    currentTime,
    isPlaying,
    seek,
    play,
    pause,
    setCurrentTime,
    setPlaying,
    addPlayStatusListener,
    addPlayFailureListener,
    addTimeChangeListener,
  } = props;

  const { t } = useTranslation();

  const shown = currentSong ? toNowPlaying(currentSong, props.streamTitle, props.streamArt) : undefined;

  useRemoteFollow(props.hostNowPlaying, {
    currentSong,
    isPlaying,
    currentTime,
    play,
    pause,
    setCurrentTime,
    load: props.followTrack,
    leave: props.leaveRemoteHost,
  });

  const live = !!currentSong && !!radioUuidOf(currentSong.path);
  usePlayerShortcuts({
    isPlaying,
    live,
    currentTime,
    duration: currentSong?.duration ?? 0,
    volume: props.volume,
    play: () => currentSong && play(),
    pause,
    setCurrentTime,
    setVolume: props.setVolume,
  });

  useAudioListener(addPlayStatusListener, (playing) => {
    if (isPlaying !== playing) setPlaying(playing);
  });

  // the alert says it once for a track that does not play and goes with the next one
  const [failed, setFailed] = useState(false);
  useAudioListener(addPlayFailureListener, () => setFailed(true));
  useEffect(() => setFailed(false), [currentSong]);

  useAudioListener(addTimeChangeListener, (time) => {
    if (round(time) !== round(currentTime)) setCurrentTime(time);
  });

  useUpdateEffect(() => seek(currentTime), [currentTime]);
  useUpdateEffect(() => (isPlaying ? play() : pause()), [isPlaying]);
  useUpdateEffect(() => {
    if (isPlaying) play();
  }, [currentSong]);

  return (
    <div id={playerId} tabIndex={-1} className={style.controls}>
      <div role="status" className={style.visuallyHidden}>
        {shown && t('player.nowPlaying', { title: shown.track.title, artist: shown.track.artist })}
      </div>
      <div role="alert" className={style.visuallyHidden}>
        {failed && (props.streamError ? t('player.streamFailed', { error: props.streamError }) : t('player.failed'))}
      </div>
      <TrackDetails
        currentSong={currentSong}
        streamTitle={props.streamTitle}
        streamArt={props.streamArt}
        streamError={props.streamError}
        openNowPlaying={props.openNowPlaying}
      />
      <div className={style.center}>
        <TransportButtons {...props} />
        {currentSong && radioUuidOf(currentSong.path) ? (
          <LiveRow isPlaying={isPlaying} currentTime={currentTime} />
        ) : (
          <SeekBar currentSong={currentSong} currentTime={currentTime} setCurrentTime={setCurrentTime} />
        )}
      </div>
      {props.hostName && <Following hostName={props.hostName} leave={props.leaveRemoteHost} />}
      <div className={style.right}>
        <VolumeControls volume={props.volume} volumeLocked={props.volumeLocked} setVolume={props.setVolume} openEqualizer={props.openEqualizer} />
      </div>
    </div>
  );
};

export default PlayerControls;
