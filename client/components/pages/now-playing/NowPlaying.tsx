import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import classNames from 'classnames';
import slugify from 'slugify';
import { MdClose as RemoveIcon, MdMusicNote as NoteIcon, MdPlayArrow as PlayIcon } from 'react-icons/md';
import type { Track } from '@shared/types/library';
import { toNowPlaying } from '../../../domain/now-playing';
import { isSourcePath } from '../../../domain/source-track';
import { isRemoteTrack } from '../../../domain/remote-track';
import { radioUuidOf } from '../../../domain/radio-track';
import { isGone } from '../../../domain/gone-items';
import type { RadioStation } from '@shared/types/radio';
import { useTranslation } from '../../../i18n';
import { useReorder } from '../../../hooks/use-reorder';
import { trackFavourite } from '../../../domain/favourites';
import style from './NowPlaying.scss';
import AudioFormatBadge from '../../ui/audio-format-badge';
import CoverFade from '../../ui/cover-fade';
import type { RenderFavourite } from '../../ui/favourite-button/FavouriteButton';
import Time from '../../ui/time';
import { useResolveUrl } from '../../../hooks/use-resolve-url';

interface NowPlayingProps {
  nowPlaying: Track[];
  currentSong: Track | null;
  streamTitle: string | null;
  streamArt: string | null;
  /** The sample rate found in the stream of the station that plays */
  streamSampleRate: number | null;
  isPlaying: boolean;
  /** The items of the Internet Archive that are gone, whose tracks can not be played */
  goneItems: string[];
  /** The station that was played last */
  station?: RadioStation;
  playTrack: (track: Track) => void;
  moveTrack: (from: number, to: number) => void;
  removeTrack: (index: number) => void;
  clearQueue: () => void;
  openLibrary: () => void;
  /** The heart of an item, which belongs to where the favourites are kept */
  renderFavourite: RenderFavourite;
  /** The loudness of the song that plays, or of the stream, which is measured by the audio of the app */
  renderLoudness: (of: { path?: string; duration?: number; sampleRate?: number }) => ReactNode;
}

const NowPlaying = ({
  nowPlaying,
  currentSong,
  streamTitle,
  streamArt,
  streamSampleRate,
  isPlaying,
  goneItems,
  station,
  playTrack,
  moveTrack,
  removeTrack,
  clearQueue,
  openLibrary,
  renderFavourite,
  renderLoudness,
}: NowPlayingProps) => {
  const { t } = useTranslation();
  const resolveUrl = useResolveUrl();
  const shown = currentSong ? toNowPlaying(currentSong, streamTitle, streamArt) : undefined;
  const [confirming, setConfirming] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLDivElement>(null);
  // a track is identified by its place in the queue, it can be in it more than once
  const { itemProps, overIndex } = useReorder(nowPlaying, moveTrack);

  // the list opens, and follows the song, with the current track in the middle
  useEffect(() => {
    if (!list.current || !current.current) return;
    list.current.scrollTop = current.current.offsetTop - (list.current.clientHeight - current.current.offsetHeight) / 2;
  }, [currentSong?.path]);

  if (!currentSong && nowPlaying.length === 0) {
    return (
      <div className={style.nowPlaying}>
        <div className={style.empty}>
          <NoteIcon className={style.emptyIcon} size="36px" />
          <div className={style.emptyTitle}>{t('nowPlaying.nothing')}</div>
          <div>{t('nowPlaying.nothingHint')}</div>
          <button type="button" className={style.emptyButton} onClick={openLibrary}>
            {t('nowPlaying.openLibrary')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={style.nowPlaying}>
      <div className={style.contents}>
        {currentSong && shown && (
          <div className={style.currentSong}>
            <CoverFade className={style.cover} src={shown.cover && resolveUrl(shown.cover)} />
            <div className={style.meta}>
              <div className={style.title}>{shown.track.title}</div>
              <div className={style.artist}>{shown.track.artist}</div>
              <div className={style.album}>{[shown.track.album, shown.track.year || undefined].filter(Boolean).join(' · ')}</div>
              <div className={style.actions}>
                <AudioFormatBadge track={shown.track} />
                {/* a track of a followed host has no path of its own to be liked by */}
                {!isRemoteTrack(currentSong.path) && renderFavourite(trackFavourite(currentSong, station), style.favourite)}
              </div>
              {radioUuidOf(currentSong.path) === undefined && !isSourcePath(currentSong.path)
                ? renderLoudness({ path: currentSong.path, duration: currentSong.duration ?? undefined, sampleRate: currentSong.sampleRate ?? undefined })
                : renderLoudness({ sampleRate: streamSampleRate ?? undefined })}
            </div>
          </div>
        )}
        <div className={style.queue}>
          <div className={style.queueHeader}>
            <span>
              {t('nowPlaying.upNext')} · {t('tracks.count', { count: nowPlaying.length })}
            </span>
            <span className={style.queueTotals}>
              <Time seconds={nowPlaying.reduce((total, track) => total + (track.duration || 0), 0)} />
              {/* the song that plays stops with the queue */}
              <button
                type="button"
                className={classNames(style.clearButton, { [style.confirming]: confirming })}
                onClick={() => {
                  if (confirming) clearQueue();
                  setConfirming(!confirming);
                }}
                onBlur={() => setConfirming(false)}
              >
                {confirming ? t('nowPlaying.clearConfirm') : t('nowPlaying.clear')}
              </button>
            </span>
          </div>
          <div className={style.tracks} ref={list}>
            {nowPlaying.map((track, index) => {
              const isCurrent = !!currentSong && track.path === currentSong.path;
              const unavailable = isGone(goneItems, track.path);

              return (
                <div
                  key={`now-playing-track-${slugify(track.path, { remove: /[*+~./()'",!:@\\]/g, lower: true })}`}
                  ref={isCurrent ? current : undefined}
                  className={classNames(style.track, { [style.current]: isCurrent, [style.unavailable]: unavailable, [style.dropTarget]: overIndex === index })}
                  onDoubleClick={() => !unavailable && playTrack(track)}
                  title={`#${index + 1} ${track.title}`}
                  // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the row is a stop of the keyboard, for the keys that move it
                  tabIndex={0}
                  {...itemProps(index, index)}
                >
                  <span className={style.number}>
                    <span className={style.numberText}>
                      {isCurrent ? (
                        <span className={classNames(style.meter, { [style.paused]: !isPlaying })} aria-hidden="true">
                          <i />
                          <i />
                          <i />
                        </span>
                      ) : (
                        index + 1
                      )}
                    </span>
                    <button
                      type="button"
                      className={style.playButton}
                      disabled={unavailable}
                      aria-label={t('nowPlaying.play', { title: track.title })}
                      onClick={() => playTrack(track)}
                    >
                      <PlayIcon size="16px" />
                    </button>
                  </span>
                  <span className={style.name}>{track.title}</span>
                  <span className={style.format}>{unavailable ? t('nowPlaying.unavailable') : <AudioFormatBadge track={track} />}</span>
                  <span className={style.duration}>{track.duration ? <Time seconds={track.duration} /> : null}</span>
                  {/* the song that plays stays: taking it out would make the next one start from the top of the queue */}
                  <button
                    type="button"
                    className={style.removeButton}
                    disabled={isCurrent}
                    aria-label={t('nowPlaying.remove', { title: track.title })}
                    title={t('nowPlaying.remove', { title: track.title })}
                    onClick={() => removeTrack(index)}
                  >
                    <RemoveIcon size="14px" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

export default NowPlaying;
