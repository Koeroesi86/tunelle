import { Fragment, useState } from 'react';
import type { ReactNode } from 'react';
import classNames from 'classnames';
import { archiveDecades, archiveSortSchema, sourceBrowseSchema } from '@shared/schemas/sources';
import type { ArchiveCollection, ArchiveDecade, ArchiveSort, SourceBrowse } from '@shared/schemas/sources';
import { searchWords } from '@shared/utils/search-words';
import { useTranslation } from '../../../i18n';
import type { SourceBrowsed } from '../../../domain/source-servers-state';
import { browseKey, pageRequest } from '../../../domain/source-library';
import LibrarySearch from '../../library/library-search/LibrarySearch';
import SortSelect from '../../ui/sort-select/SortSelect';
import style from './ArchiveLibrary.scss';

interface ArchiveLibraryProps {
  collection: ArchiveCollection;
  /** What the Archive answered to the requests, by the key of the request */
  browsed: SourceBrowsed;
  /** The albums of a request, which are connected to the store */
  renderAlbums: (request: SourceBrowse) => ReactNode;
}

/** The longest search a request takes */
const maxQuery = 200;

/** The orders each page offers: the dates of the public domain hold junk. See docs/app/internet-archive-search.md */
const sortFields: Record<ArchiveCollection, readonly ArchiveSort[]> = {
  live: archiveSortSchema.options,
  publicDomain: ['week', 'added'],
};

/** The page of a collection of the Internet Archive: what it is searched for, filtered and sorted by, and the items that were found */
const ArchiveLibrary = ({ collection, browsed, renderAlbums }: ArchiveLibraryProps) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<ArchiveSort>();
  const [lossless, setLossless] = useState(false);
  const [decade, setDecade] = useState<ArchiveDecade>();
  const searched = query.trim().slice(0, maxQuery);
  const request = sourceBrowseSchema.parse({
    what: 'archive',
    serverId: 'archive',
    collection,
    query: searched,
    sort,
    lossless: lossless || undefined,
    decade,
    start: 0,
    size: 1,
  });
  const error = browsed[browseKey(pageRequest(request, 0))]?.error;

  return (
    <div className={style.archiveLibrary}>
      <div className={style.toolbar}>
        <LibrarySearch search={query} setSearch={setQuery} label={t('archive.search')} />
        <div className={style.filters}>
          {collection === 'live' && (
            <select
              className={classNames(style.decade, { [style.limited]: decade })}
              aria-label={t('archive.decades')}
              value={decade ?? ''}
              onChange={(event) => setDecade(archiveDecades.find((known) => String(known) === event.target.value))}
            >
              <option value="">{t('archive.allYears')}</option>
              {archiveDecades.map((known) => (
                <option key={known} value={known}>
                  {t(`archive.decade.${known}`)}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className={classNames(style.lossless, { [style.limited]: lossless })}
            aria-pressed={lossless}
            onClick={() => setLossless(!lossless)}
          >
            {t('archive.lossless')}
          </button>
          <SortSelect
            fields={sortFields[collection]}
            directional={false}
            labels={{
              prefix: t('library.sort'),
              field: t('library.sort'),
              direction: t('library.sort'),
              default: t(searchWords(searched) ? 'archive.sort.relevance' : 'archive.sort.downloads'),
              fields: {
                week: t('archive.sort.week'),
                added: t('sources.sortRecent'),
                newest: t('archive.sort.newest'),
                oldest: t('archive.sort.oldest'),
              },
              directions: { asc: '', desc: '' },
            }}
            sort={sort && { field: sort, direction: 'asc' }}
            setSort={(next) => setSort(next?.field)}
          />
        </div>
      </div>
      {error && (
        <div className={style.error} role="alert">
          {t('archive.failed', { error })}
        </div>
      )}
      <div className={style.view}>
        {/* another request is another list, which starts from its top */}
        <Fragment key={browseKey(request)}>{renderAlbums(request)}</Fragment>
      </div>
    </div>
  );
};

export default ArchiveLibrary;
