import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { Folder, Track } from '@shared/types/library';
import { cycleSort } from '@shared/types/library-query';
import type { TrackSort, TrackSortField } from '@shared/types/library-query';
import { useTranslation } from '../../../i18n';
import { useScrollSeparator } from '../../../hooks/use-scroll-separator';
import { usePageLoader } from '../../../hooks/use-page-loader';
import { useWindowedList } from '../../../hooks/use-windowed-list';
import type { LibraryQuery } from '@shared/types/library-query';
import { selectedFolders } from '../../../domain/library-query';
import { getCachedItem } from '../../../domain/page-cache';
import type { PageCache } from '../../../domain/page-cache';
import { isOffline } from '../../../domain/offline-folders';
import style from './TrackView.scss';
import TrackViewItem from '../track-view-item';
import type { TrackActionSlot, TrackLabels } from '../track-view-item/TrackViewItem';

/** The height of a row in px, matching .trackViewItem in TrackViewItem.scss */
const rowHeight = 28;

interface TrackViewProps {
  tracks: PageCache<Track>;
  currentSong: Track | null;
  /** The folders kept offline, a list that has no folders omits them */
  offlineFolders?: string[];
  /** The codecs that no decoder plays, with the ffmpeg decoders that would; omitted when every codec plays */
  missingDecoders?: Record<string, string[]>;
  /** The sort of the list, undefined is the default order */
  sort: TrackSort | undefined;
  /** The selected folders and the folders of the library, the selection can hold a folder the library no longer has */
  selected?: string[];
  folders?: Folder[];
  /** The text the tracks are searched for, undefined is no search */
  search: string | undefined;
  playTracks: (tracks: Track[]) => void;
  loadPage: (page: number) => void;
  /** The pages after the window that are fetched as well, so they are there before the scroll gets to them; none for the local library */
  pagesAhead?: number;
  /** Told which pages the window wants, for the requests of the others to be dropped; none for the local library */
  keepPages?: (pages: number[]) => void;
  setSort: (sort: TrackSort | undefined) => void;
  /** The selected tracks by their path */
  selectedTracks: Record<string, Track>;
  toggleTrack: (track: Track) => void;
  selectTracks: (tracks: Track[]) => void;
  clearSelection: () => void;
  /** The whole list for the selection, as the pages not fetched yet are not in the cache */
  fetchAll: (query: LibraryQuery<TrackSort>) => Promise<Track[]>;
  /** The buttons at the end of a row, which belong to where the tracks are from; none when omitted */
  renderActions?: (track: Track, slot: TrackActionSlot) => ReactNode;
}

const noFolders: string[] = [];
const noKnownFolders: Folder[] = [];

const TrackView = ({
  currentSong,
  playTracks,
  tracks,
  offlineFolders = noFolders,
  missingDecoders,
  sort,
  selected = noFolders,
  folders = noKnownFolders,
  search,
  loadPage,
  pagesAhead,
  keepPages,
  setSort,
  selectedTracks,
  toggleTrack,
  selectTracks,
  clearSelection,
  fetchAll,
  renderActions,
}: TrackViewProps) => {
  const { t } = useTranslation();
  const headerLabels = useMemo<TrackLabels>(
    () => ({
      duration: t('tracks.duration'),
      artist: t('tracks.artist'),
      year: t('tracks.year'),
      album: t('tracks.album'),
      track: '#',
      title: t('tracks.title'),
    }),
    [t]
  );
  const { separator, listing: scrolled } = useScrollSeparator(style.scrolled);
  const { listing, firstIndex, lastIndex, offsetTop, height } = useWindowedList({ itemCount: tracks.total ?? 0, rowHeight });
  const setListing = useCallback(
    (element: HTMLDivElement | null) => {
      listing.current = element;
      scrolled.current = element;
    },
    [listing, scrolled]
  );
  usePageLoader(tracks, firstIndex, lastIndex, loadPage, pagesAhead, keepPages);

  const folderSelection = selectedFolders(selected, folders);
  const query = { sort, folders: folderSelection, search };
  const queryKey = JSON.stringify(query);
  // another sort, other folders or another search are another list, which starts from its top
  useEffect(() => {
    if (listing.current) listing.current.scrollTop = 0;
  }, [listing, queryKey]);

  // Tab reaches one row of the list, the one that had the focus last, or the first while it is not on screen
  const [focusedPath, setFocusedPath] = useState<string | undefined>(undefined);
  const focusTrack = useCallback((track: Track) => setFocusedPath(track.path), []);
  const shownTracks = Array.from({ length: lastIndex - firstIndex }, (_, offset) => getCachedItem(tracks, firstIndex + offset));
  const shownPaths = shownTracks.flatMap((track) => (track ? [track.path] : []));
  const tabStopPath = focusedPath && shownPaths.includes(focusedPath) ? focusedPath : shownPaths[0];

  const selectedCount = Object.keys(selectedTracks).length;
  const sortBy = useCallback((field: TrackSortField) => setSort(cycleSort(sort, field)), [setSort, sort]);

  const doubleClickTrack = useCallback(
    (track: Track) => {
      playTracks([track]);
      selectTracks([track]);
    },
    [playTracks, selectTracks]
  );

  const selectAll = () => fetchAll(query).then(selectTracks).catch(console.error);

  return (
    <div className={style.tracks} role="grid" aria-label={t('library.songs')}>
      <TrackViewItem track={headerLabels} isHeader sort={sort} onSort={sortBy} />
      <div ref={separator} className={style.separator} />
      {search && tracks.total === 0 && <div className={style.empty}>{t('library.noResults', { search })}</div>}
      <div className={style.listing} ref={setListing}>
        <div className={style.window} style={{ height, paddingTop: offsetTop }}>
          {shownTracks.map((track, offset) =>
            track ? (
              <TrackViewItem
                key={track.path}
                track={track}
                isSelected={Object.hasOwn(selectedTracks, track.path)}
                isCurrent={currentSong?.path === track.path}
                isOffline={isOffline(track.path, offlineFolders)}
                missingDecoders={track.codec ? missingDecoders?.[track.codec.toUpperCase()] : undefined}
                clickTrack={toggleTrack}
                doubleClickTrack={doubleClickTrack}
                isTabStop={track.path === tabStopPath}
                focusTrack={focusTrack}
                renderActions={renderActions}
              />
            ) : (
              <div key={firstIndex + offset} className={style.placeholder} />
            )
          )}
        </div>
      </div>
      <div className={style.footer}>
        <span className={style.count}>{t('tracks.count', { count: tracks.total ?? 0 })}</span>
        <div className={style.controls}>
          <button disabled={selectedCount === 0} onClick={clearSelection}>
            {t('tracks.clearSelection')}
          </button>
          <button onClick={selectAll}>{t('tracks.selectAll')}</button>
          <button className={style.play} disabled={selectedCount === 0} onClick={() => playTracks(Object.values(selectedTracks))}>
            {t('tracks.playSelected')}
          </button>
        </div>
      </div>
    </div>
  );
};

export default TrackView;
