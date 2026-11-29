import { Fragment, useState } from 'react';
import type { ReactNode } from 'react';
import { archiveCollectionSchema, sourceBrowseSchema } from '@shared/schemas/sources';
import type { ArchiveCollection, SourceBrowse } from '@shared/schemas/sources';
import { useTranslation } from '../../../i18n';
import type { SourceBrowsed } from '../../../domain/source-servers-state';
import { browseKey, pageRequest } from '../../../domain/source-library';
import LibrarySearch from '../../library/library-search/LibrarySearch';
import style from './ArchiveLibrary.scss';

interface ArchiveLibraryProps {
  /** What the Archive answered to the requests, by the key of the request */
  browsed: SourceBrowsed;
  /** The albums of a request, which are connected to the store */
  renderAlbums: (request: SourceBrowse) => ReactNode;
}

const collectionNames = { live: 'archive.live', publicDomain: 'archive.publicDomain' } as const;

/** The longest search a request takes */
const maxQuery = 200;

/** The page of the Internet Archive: what it is searched for, the collection it is limited to, and the items that were found */
const ArchiveLibrary = ({ browsed, renderAlbums }: ArchiveLibraryProps) => {
  const { t } = useTranslation();
  const [collection, setCollection] = useState<ArchiveCollection>('live');
  const [query, setQuery] = useState('');
  const request = sourceBrowseSchema.parse({
    what: 'archive',
    serverId: 'archive',
    collection,
    query: query.trim().slice(0, maxQuery),
    start: 0,
    size: 1,
  });
  const error = browsed[browseKey(pageRequest(request, 0))]?.error;

  return (
    <div className={style.archiveLibrary}>
      <div className={style.toolbar}>
        <LibrarySearch search={query} setSearch={setQuery} label={t('archive.search')} />
        <div className={style.collections} role="group" aria-label={t('archive.collection')}>
          {archiveCollectionSchema.options.map((name) => (
            <button key={name} type="button" aria-pressed={collection === name} onClick={() => setCollection(name)}>
              {t(collectionNames[name])}
            </button>
          ))}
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
