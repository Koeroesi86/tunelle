import { useCallback, useEffect } from 'react';
import type { ReactNode } from 'react';
import classNames from 'classnames';
import type { AlbumSummary, Folder } from '@shared/types/library';
import type { AlbumSort as AlbumSortValue } from '@shared/types/library-query';
import { useTranslation } from '../../../i18n';
import { useScrollSeparator } from '../../../hooks/use-scroll-separator';
import { usePageLoader } from '../../../hooks/use-page-loader';
import { useTileGrid } from '../../../hooks/use-tile-grid';
import { useWindowedList } from '../../../hooks/use-windowed-list';
import { getCachedItem } from '../../../domain/page-cache';
import type { PageCache } from '../../../domain/page-cache';
import style from './AlbumView.scss';
import AlbumViewThumbnail from '../album-view-thumbnail/AlbumViewThumbnail';
import type { AlbumActionSlot } from '../album-view-thumbnail/AlbumViewThumbnail';
import CoverSizeSlider from '../../ui/cover-size-slider';
import LoadingIndicator from '../../ui/loading-indicator';
import { selectedFolders } from '../../../domain/library-query';

const noFolders: string[] = [];
const noKnownFolders: Folder[] = [];

/** The gap between two covers in px, the covers grow to fill the width; matching .row in AlbumView.scss */
const columnGap = 18;
/** The space under a thumbnail and the height of its lines of text in px, matching .albumViewThumbnail in AlbumViewThumbnail.scss */
const rowGap = 22;
const textHeight = 66;
/** A row is a square cover and the text under it */
const rowHeightOf = (coverWidth: number) => coverWidth + textHeight + rowGap;

interface AlbumViewProps {
  albums: PageCache<AlbumSummary>;
  /** The sort of the list and the folders it is limited to, the selection can hold a folder the library no longer has; a list that has no folders omits them */
  sort: AlbumSortValue | undefined;
  selected?: string[];
  folders?: Folder[];
  /** The text the albums are searched for, undefined is no search */
  search: string | undefined;
  /** The first answer of the Internet Archive is waited for, so there is no count yet */
  loadingFromArchive?: boolean;
  /** The tracks of an album are not in the list, the container fetches them where the album is from */
  openAlbum: (album: AlbumSummary) => void;
  playAlbum: (album: AlbumSummary) => void;
  /** The path of the album that is waited for to be played */
  awaitedAlbum?: string;
  loadPage: (page: number) => void;
  /** The pages after the window that are fetched as well, so they are there before the scroll gets to them; none for the local library */
  pagesAhead?: number;
  /** Told which pages the window wants, for the requests of the others to be dropped; none for the local library */
  keepPages?: (pages: number[]) => void;
  /** The folders that cannot be reached, whose albums are dimmed; a list that has none omits them */
  offlineFolders?: string[];
  /** The buttons on the corners of the covers, which belong to where the albums are from; none when omitted */
  renderActions?: (album: AlbumSummary, slot: AlbumActionSlot) => ReactNode;
  /** The least width of a cover in px, which the slider of the bar below the list sets */
  coverSize: number;
  setCoverSize: (size: number) => void;
  /** What the bar above the list holds, no bar when omitted (the sort of the albums is in the header of the library) */
  toolbar?: ReactNode;
}

const AlbumView = ({
  openAlbum,
  playAlbum,
  awaitedAlbum,
  albums,
  sort,
  selected = noFolders,
  folders = noKnownFolders,
  search,
  loadingFromArchive,
  coverSize,
  setCoverSize,
  loadPage,
  pagesAhead,
  keepPages,
  toolbar,
  offlineFolders,
  renderActions,
}: AlbumViewProps) => {
  const { t } = useTranslation();
  const { separator, listing: scrolled } = useScrollSeparator(style.scrolled);
  const { listing, columns, rowHeight, firstIndex, lastIndex, offsetTop, height } = useWindowedList({
    itemCount: albums.total ?? 0,
    rowHeight: rowHeightOf,
    itemWidth: coverSize,
    gap: columnGap,
  });
  usePageLoader(albums, firstIndex, lastIndex, loadPage, pagesAhead, keepPages);
  const { tileProps } = useTileGrid({ listing, itemCount: albums.total ?? 0, columns, rowHeight, firstIndex, lastIndex });

  const queryKey = JSON.stringify([sort, selectedFolders(selected, folders), search]);
  // another sort, other folders or another search are another list, which starts from its top
  useEffect(() => {
    if (listing.current) listing.current.scrollTop = 0;
  }, [listing, queryKey]);

  const setListing = useCallback(
    (element: HTMLDivElement | null) => {
      listing.current = element;
      scrolled.current = element;
    },
    [listing, scrolled]
  );

  const rows = Array.from({ length: Math.ceil((lastIndex - firstIndex) / columns) }, (_, row) =>
    Array.from({ length: Math.min(columns, lastIndex - firstIndex - row * columns) }, (__, column) => firstIndex + row * columns + column)
  );

  return (
    <div className={classNames(style.albums, { [style.withToolbar]: toolbar })}>
      {toolbar && <div className={style.toolbar}>{toolbar}</div>}
      <div ref={separator} className={style.separator} />
      {search && albums.total === 0 && <div className={style.empty}>{t('library.noResults', { search })}</div>}
      {loadingFromArchive && (
        <div className={style.empty}>
          <LoadingIndicator label={t('archive.loading')} />
        </div>
      )}
      <div className={style.listing} ref={setListing}>
        <div className={style.window} style={{ height, paddingTop: offsetTop }}>
          {rows.map((indexes) => (
            <div key={indexes[0]} className={style.row} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, height: rowHeight }}>
              {indexes.map((index) => {
                const album = getCachedItem(albums, index);
                return album ? (
                  <AlbumViewThumbnail
                    key={album.id}
                    album={album}
                    offlineFolders={offlineFolders}
                    renderActions={renderActions}
                    selectAlbum={openAlbum}
                    playAlbum={playAlbum}
                    loading={album.path === awaitedAlbum}
                    tile={tileProps(index)}
                  />
                ) : (
                  <div key={index} className={style.placeholder} />
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className={style.footer}>
        <span>{!loadingFromArchive && t('albums.count', { count: albums.total ?? 0 })}</span>
        <CoverSizeSlider size={coverSize} setSize={setCoverSize} />
      </div>
    </div>
  );
};

export default AlbumView;
