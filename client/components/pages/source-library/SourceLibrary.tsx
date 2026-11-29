import { Fragment, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { sourceBrowseSchema, sourceCapabilities } from '@shared/schemas/sources';
import type { LibraryKind, LibrarySort, SourceBrowse, SourceKind, SourceServerInfo } from '@shared/schemas/sources';
import { useTranslation } from '../../../i18n';
import type { SourceBrowsed } from '../../../domain/source-servers-state';
import { browseKey, pageRequest } from '../../../domain/source-library';
import LibrarySearch from '../../library/library-search/LibrarySearch';
import BackButton from '../../ui/back-button';
import SortSelect from '../../ui/sort-select/SortSelect';
import style from './SourceLibrary.scss';

interface SourceLibraryProps {
  kind: SourceKind;
  section: LibraryKind;
  servers: SourceServerInfo[];
  /** What the servers answered to the requests, by the key of the request */
  browsed: SourceBrowsed;
  load: () => void;
  /** The lists of a server, which are connected to the store: the request is the first page of the list, and what is opened in it is told back */
  renderAlbums: (request: SourceBrowse) => ReactNode;
  renderArtists: (request: SourceBrowse, open: (artist: { id: string; name: string }) => void) => ReactNode;
  renderTracks: (request: SourceBrowse, setTitleOrder?: (title: boolean) => void) => ReactNode;
}

interface Artist {
  id: string;
  name: string;
}

const titleField = ['title'] as const;

/** The request of the list that is shown: where the person is wins over the search, which wins over the section */
const requestOf = (serverId: string, section: LibraryKind, sort: LibrarySort, query: string, artist: Artist | undefined, inLibrary: boolean): SourceBrowse =>
  sourceBrowseSchema.parse(
    artist
      ? { what: 'albums', serverId, id: artist.id }
      : query
        ? { what: 'search', serverId, query }
        : inLibrary
          ? { what: 'library', serverId, kind: section, sort, start: 0, size: 1 }
          : { what: 'artists', serverId }
  );

const SourceLibrary = ({ kind, section, servers, browsed, load, renderAlbums, renderArtists, renderTracks }: SourceLibraryProps) => {
  const { t } = useTranslation();
  const [serverId, setServerId] = useState<string | undefined>(undefined);
  const [sort, setSort] = useState<LibrarySort>('recent');
  const [query, setQuery] = useState('');
  const [artist, setArtist] = useState<Artist | undefined>(undefined);
  const { library } = sourceCapabilities[kind];
  const server = servers.find((known) => known.id === serverId) ?? servers.at(0);

  useEffect(() => {
    load();
  }, []);

  if (!server) return <div className={style.hint}>{t('sources.none')}</div>;

  const inLibrary = library?.sections.includes(section) === true;
  const request = requestOf(server.id, section, sort, query.trim(), artist, inLibrary);
  const error = browsed[browseKey(pageRequest(request, 0))]?.error;
  const title = artist?.name;
  const search = (text: string) => {
    setArtist(undefined);
    setQuery(text);
  };

  // the albums of an artist replace the section; a server without the section lists its artists
  const kindShown = artist ? 'albums' : query.trim() || inLibrary ? section : 'artists';

  const toolbar = (
    <div className={style.toolbar}>
      {servers.length > 1 && (
        <select
          className={style.server}
          aria-label={t('sources.server')}
          value={server.id}
          onChange={(event) => {
            setServerId(event.target.value);
            setArtist(undefined);
          }}
        >
          {servers.map((known) => (
            <option key={known.id} value={known.id}>
              {known.name}
            </option>
          ))}
        </select>
      )}
      {title ? (
        <>
          <BackButton onClick={() => setArtist(undefined)} />
          <span className={style.title} title={title}>
            {title}
          </span>
        </>
      ) : (
        <LibrarySearch search={query} setSearch={search} />
      )}
      {!title && !query.trim() && inLibrary && (library?.sorts.length ?? 0) > 1 && (
        <SortSelect
          fields={titleField}
          directional={false}
          labels={{
            prefix: t('library.sort'),
            field: t('sources.sort'),
            direction: t('sources.sort'),
            default: t('sources.sortRecent'),
            fields: { title: t('sources.sortTitle') },
            directions: { asc: '', desc: '' },
          }}
          sort={sort === 'title' ? { field: 'title', direction: 'asc' } : undefined}
          setSort={(next) => setSort(next ? 'title' : 'recent')}
        />
      )}
    </div>
  );

  return (
    <div className={style.sourceLibrary}>
      {toolbar}
      {error && (
        <div className={style.error} role="alert">
          {t('sources.failed', { error })}
        </div>
      )}
      <div className={style.view}>
        {/* another request is another list, which starts from its top */}
        <Fragment key={browseKey(request)}>
          {kindShown === 'albums' && renderAlbums(request)}
          {kindShown === 'artists' && renderArtists(request, setArtist)}
          {kindShown === 'tracks' && renderTracks(request, request.what === 'library' ? (byTitle) => setSort(byTitle ? 'title' : 'recent') : undefined)}
        </Fragment>
      </div>
    </div>
  );
};

export default SourceLibrary;
