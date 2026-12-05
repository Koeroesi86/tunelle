import { memo } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import classNames from 'classnames';
import { FaCaretDown, FaCaretUp } from 'react-icons/fa';
import type { Track } from '@shared/types/library';
import type { TrackSort, TrackSortField } from '@shared/types/library-query';
import { useTranslation } from '../../../i18n';
import style from './TrackViewItem.scss';
import Time from '../../ui/time';
import AudioFormatBadge from '../../ui/audio-format-badge';

/** The header row displays labels in place of the track values */
export type TrackLabels = Record<'duration' | 'artist' | 'year' | 'album' | 'track' | 'title', string>;

interface TrackViewItemFieldProps {
  className?: string;
  children?: ReactNode;
}

const TrackViewItemField = ({ className = '', children = null }: TrackViewItemFieldProps) => (
  <div role="gridcell" className={classNames(style.field, className)}>
    {children}
  </div>
);

interface TrackViewHeaderFieldProps {
  field: TrackSortField;
  className: string;
  label: string;
  sort: TrackSort | undefined;
  onSort: (field: TrackSortField) => void;
}

const ariaSorts = { asc: 'ascending', desc: 'descending' } as const;

/** A column header that sorts by its column when it is clicked, and shows the direction while it is the sorted column */
const TrackViewHeaderField = ({ field, className, label, sort, onSort }: TrackViewHeaderFieldProps) => {
  const active = sort?.field === field ? sort : undefined;

  return (
    <div role="columnheader" aria-sort={active ? ariaSorts[active.direction] : 'none'} className={classNames(style.field, style.sortable, className)}>
      <button type="button" onClick={() => onSort(field)}>
        {label}
        {active?.direction === 'asc' && <FaCaretUp aria-hidden />}
        {active?.direction === 'desc' && <FaCaretDown aria-hidden />}
      </button>
    </div>
  );
};

/** The classes that place the buttons of a row */
export interface TrackActionSlot {
  heartClass: string;
  actionClass: string;
}

interface TrackViewItemProps {
  track: Track | TrackLabels;
  /** The sort of the list and how to change it, the header sorts by a column when it has them */
  sort?: TrackSort;
  onSort?: (field: TrackSortField) => void;
  isHeader?: boolean;
  isSelected?: boolean;
  isCurrent?: boolean;
  /** The track is in a library folder that cannot be reached right now */
  isOffline?: boolean;
  /** The ffmpeg decoders that would play the track, any one of them; none when the track plays. The row says which one is missing */
  missingDecoders?: string[];
  clickTrack?: (track: Track) => void;
  doubleClickTrack?: (track: Track) => void;
  /** The one row of the list that Tab reaches, the arrow keys move from it to the others */
  isTabStop?: boolean;
  focusTrack?: (track: Track) => void;
  /** The buttons at the end of the row (a favourite, a playlist, the queue), which belong to where the track is from; none when omitted */
  renderActions?: (track: Track, slot: TrackActionSlot) => ReactNode;
}

const focusSibling = (sibling: Element | null) => sibling instanceof HTMLElement && sibling.focus();

const TrackViewItem = ({
  track,
  isSelected = false,
  isCurrent = false,
  isOffline = false,
  missingDecoders,
  isHeader = false,
  sort,
  onSort,
  clickTrack = () => {},
  doubleClickTrack = () => {},
  isTabStop = false,
  focusTrack = () => {},
  renderActions,
}: TrackViewItemProps) => {
  const { t } = useTranslation();

  const renderField = (field: TrackSortField, className: string, content: ReactNode) =>
    isHeader && onSort && !('path' in track) ? (
      <TrackViewHeaderField field={field} className={className} label={track[field]} sort={sort} onSort={onSort} />
    ) : (
      <TrackViewItemField className={className}>{content}</TrackViewItemField>
    );

  // Enter plays, Space selects as a click does, the arrows go to the row above and below; a key of a button inside the row stays its own
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || !('path' in track)) return;
    const actions: Record<string, () => void> = {
      Enter: () => doubleClickTrack(track),
      ' ': () => clickTrack(track),
      ArrowDown: () => focusSibling(event.currentTarget.nextElementSibling),
      ArrowUp: () => focusSibling(event.currentTarget.previousElementSibling),
    };
    if (!Object.hasOwn(actions, event.key)) return;
    event.preventDefault();
    actions[event.key]();
  };

  return (
    <div
      role="row"
      tabIndex={isTabStop ? 0 : -1}
      aria-selected={isHeader ? undefined : isSelected}
      title={isOffline ? t('folders.offlineHint') : missingDecoders && t('tracks.missingDecoder', { decoders: missingDecoders.join(', ') })}
      className={classNames(style.trackViewItem, {
        [style.offline]: isOffline,
        [style.unplayable]: missingDecoders !== undefined,
        [style.header]: isHeader,
        [style.selected]: isSelected,
        [style.current]: isCurrent,
      })}
      onClick={() => 'path' in track && clickTrack(track)}
      onDoubleClick={() => 'path' in track && doubleClickTrack(track)}
      onKeyDown={onKeyDown}
      onFocus={() => 'path' in track && focusTrack(track)}
    >
      <TrackViewItemField className={style.playing}>{isCurrent && <span className={style.bars} aria-hidden />}</TrackViewItemField>
      {renderField('track', style.trackNo, track.track || '-')}
      {renderField('title', style.title, track.title || '-')}
      {renderField('artist', style.artist, track.artist || '-')}
      {renderField('album', style.album, track.album || '-')}
      {renderField('year', style.year, track.year || '-')}
      <TrackViewItemField className={style.format}>
        {'path' in track && <AudioFormatBadge track={track} className={classNames(style.pill, { [style.lossless]: track.lossless })} />}
      </TrackViewItemField>
      <TrackViewItemField className={style.actions}>
        {'path' in track && renderActions?.(track, { heartClass: style.heart, actionClass: style.action })}
      </TrackViewItemField>
      {renderField('duration', style.duration, typeof track.duration === 'string' ? track.duration : <Time seconds={track.duration} />)}
    </div>
  );
};

export default memo(TrackViewItem);
