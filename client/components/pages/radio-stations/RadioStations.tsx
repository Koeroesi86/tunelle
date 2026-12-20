import { useEffect, useState } from 'react';
import classNames from 'classnames';
import { MdArrowDownward as DescendingIcon, MdArrowUpward as AscendingIcon, MdPlayArrow as PlayIcon, MdWarningAmber as WarningIcon } from 'react-icons/md';
import type { RadioOption, RadioQuery, RadioStation } from '@shared/types/radio';
import { countRadioFilters, parseRadioQuery, radioBitrates, radioSortFields } from '@shared/types/radio-query';
import type { RadioSortField } from '@shared/types/radio-query';
import type { RadioState } from '../../../domain/radio-state';
import { useTranslation } from '../../../i18n';
import { useDelayedValue } from '../../../hooks/use-delayed-value';
import { useUpdateEffect } from '../../../hooks/use-update-effect';
import { stationFavourite } from '../../../domain/favourites';
import type { Translator } from '@shared/locales/translate';
import type { RenderFavourite } from '../../ui/favourite-button/FavouriteButton';
import StationLogo from '../../ui/station-logo';
import style from './RadioStations.scss';
import { radioPageSize } from '@shared/constants/radio';

interface RadioStationsProps {
  radio: RadioState;
  currentStation?: string;
  /** The codecs that no decoder plays, with the ffmpeg decoders that would; a station of one cannot be played */
  missingDecoders?: Record<string, string[]>;
  search: (query: RadioQuery) => void;
  /** The heart of an item, which belongs to where the favourites are kept */
  renderFavourite: RenderFavourite;
  loadTags: () => void;
  loadOptions: () => void;
  play: (station: RadioStation) => void;
}

const searchDelay = 400;

// the columns of the list; the ones with a sort sort it from their header, the names from A and the bitrate from the highest
const columns: { column: 'name' | 'genres' | 'codec' | 'bitrate' | 'plays' | 'country'; sort?: { field: RadioSortField; ascending: boolean } }[] = [
  { column: 'name', sort: { field: 'name', ascending: true } },
  { column: 'genres' },
  { column: 'codec' },
  { column: 'bitrate', sort: { field: 'bitrate', ascending: false } },
  { column: 'plays', sort: { field: 'popularity', ascending: false } },
  { column: 'country', sort: { field: 'country', ascending: true } },
];

const genresOf = ({ tags }: RadioStation) => tags.slice(0, 3).join(', ');

const byName = <T extends { name: string }>(items: T[], locale: string) => [...items].sort((a, b) => a.name.localeCompare(b.name, locale));

interface FilterSelectProps {
  label: string;
  allLabel: string;
  value: string | undefined;
  options: RadioOption[];
  onChange: (value: string | undefined) => void;
  formatNumber: Translator['formatNumber'];
}

/** A value that was saved but is not among the loaded ones (the list failed to load) stays selectable as it is */
const FilterSelect = ({ label, allLabel, value, options, onChange, formatNumber }: FilterSelectProps) => (
  <select
    className={classNames(style.select, { [style.active]: Boolean(value) })}
    aria-label={label}
    value={value ?? ''}
    onChange={(event) => onChange(event.target.value || undefined)}
  >
    <option value="">{allLabel}</option>
    {value && !options.some((option) => option.value === value) && <option value={value}>{value}</option>}
    {options.map((option) => (
      <option key={option.value} value={option.value}>
        {option.name} ({formatNumber(option.stationCount)})
      </option>
    ))}
  </select>
);

const RadioStations = ({ radio, currentStation, missingDecoders, search, loadTags, loadOptions, play, renderFavourite }: RadioStationsProps) => {
  const { t, formatNumber, language } = useTranslation();
  const missingTitle = ({ codec }: RadioStation) => {
    const decoders = missingDecoders?.[codec.toUpperCase()];
    return decoders && t('tracks.missingDecoder', { decoders: decoders.join(', ') });
  };
  const { query, offset, hasMore, stations, tags, countries, languages, codecs, loading, error, failed, unreachable } = radio;
  const warningOf = ({ uuid }: RadioStation) => {
    if (failed.includes(uuid)) return t('radio.failed');

    return unreachable.includes(uuid) ? t('radio.unreachable') : undefined;
  };
  const filterCount = countRadioFilters(query);
  const change = (changes: RadioQuery) => search({ ...query, ...changes });
  const [name, setName] = useState(query.name ?? '');
  const delayedName = useDelayedValue(name, searchDelay);

  useEffect(() => {
    loadTags();
    loadOptions();
    search(query);
    // the list as it was left, the genres and the values to filter by load when the panel is first shown
  }, []);

  // the saved filters arrive after the panel is shown
  useUpdateEffect(() => setName(query.name ?? ''), [query.name]);

  useUpdateEffect(() => {
    // a search that already has this name (the filters were cleared) is not run again
    if ((delayedName.trim() || undefined) !== query.name) change({ name: delayedName.trim() || undefined });
  }, [delayedName]);

  const sortField = query.sort ?? 'popularity';
  const descending = query.descending !== false;

  // the sorted column flips its direction, any other one starts in its own
  const sortByColumn = (field: RadioSortField, ascending: boolean) =>
    change({ sort: parseRadioQuery({ sort: field }).sort, descending: (field === sortField ? descending : ascending) ? false : undefined });

  const clearFilters = () => {
    setName('');
    search({ sort: query.sort, descending: query.descending });
  };

  return (
    <div className={style.radioStations}>
      <div className={style.controls}>
        <input className={style.search} type="search" placeholder={t('radio.search')} value={name} onChange={(event) => setName(event.target.value)} />
        <div className={style.group} role="group" aria-label={t('radio.filters')}>
          <select
            className={classNames(style.select, { [style.active]: Boolean(query.tag) })}
            aria-label={t('radio.genre')}
            value={query.tag ?? ''}
            onChange={(event) => change({ tag: event.target.value || undefined })}
          >
            <option value="">{t('radio.allGenres')}</option>
            {/* the directory gives the most used genres and languages, both are listed by name */}
            {byName(tags, language).map((tag) => (
              <option key={tag.name} value={tag.name}>
                {tag.name} ({formatNumber(tag.stationCount)})
              </option>
            ))}
          </select>
          <FilterSelect
            label={t('radio.country')}
            allLabel={t('radio.allCountries')}
            value={query.country}
            options={countries}
            onChange={(country) => change({ country })}
            formatNumber={formatNumber}
          />
          <FilterSelect
            label={t('radio.language')}
            allLabel={t('radio.allLanguages')}
            value={query.language}
            options={byName(languages, language)}
            onChange={(language) => change({ language })}
            formatNumber={formatNumber}
          />
          <FilterSelect
            label={t('radio.codec')}
            allLabel={t('radio.allCodecs')}
            value={query.codec}
            options={codecs}
            onChange={(codec) => change({ codec })}
            formatNumber={formatNumber}
          />
          <select
            className={classNames(style.select, { [style.active]: query.bitrateMin !== undefined })}
            aria-label={t('radio.minimumBitrate')}
            value={query.bitrateMin ?? ''}
            onChange={(event) => change({ bitrateMin: radioBitrates.find((bitrate) => `${bitrate}` === event.target.value) })}
          >
            <option value="">{t('radio.anyBitrate')}</option>
            {radioBitrates.map((bitrate) => (
              <option key={bitrate} value={bitrate}>
                {t('radio.bitrateMinimum', { bitrate })}
              </option>
            ))}
          </select>
          <button className={style.clear} type="button" disabled={filterCount === 0} onClick={clearFilters}>
            {filterCount > 0 ? t('radio.clearFiltersCount', { count: filterCount }) : t('radio.clearFilters')}
          </button>
        </div>
        <div className={classNames(style.group, style.sorting)} role="group" aria-label={t('radio.sorting')}>
          <select
            className={style.select}
            aria-label={t('radio.sortBy')}
            value={sortField}
            onChange={(event) => change({ sort: parseRadioQuery({ sort: event.target.value }).sort })}
          >
            {radioSortFields.map((field) => (
              <option key={field} value={field}>
                {t(`radio.sort.${field}`)}
              </option>
            ))}
          </select>
          <button
            className={style.order}
            type="button"
            aria-label={`${t('radio.direction')}: ${descending ? t('radio.descending') : t('radio.ascending')}`}
            onClick={() => change({ descending: descending ? false : undefined })}
          >
            {descending ? <DescendingIcon size="14px" /> : <AscendingIcon size="14px" />}
          </button>
        </div>
      </div>
      {stations.length > 0 && (
        <div className={classNames(style.stations, style.headerRow)} role="table" aria-label={t('nav.radio')}>
          <div className={classNames(style.station, style.header)} role="row">
            <span />
            {columns.map(({ column, sort }) => (
              <span
                key={column}
                className={classNames({ [style.right]: column === 'bitrate' || column === 'plays' })}
                title={column === 'plays' ? t('radio.playsTitle') : undefined}
                role="columnheader"
                aria-sort={sort && sortField === sort.field ? (descending ? 'descending' : 'ascending') : sort ? 'none' : undefined}
              >
                {sort ? (
                  <button type="button" onClick={() => sortByColumn(sort.field, sort.ascending)}>
                    {t(`radio.column.${column}`)}
                    {sortField === sort.field && (descending ? <DescendingIcon size="10px" /> : <AscendingIcon size="10px" />)}
                  </button>
                ) : (
                  t(`radio.column.${column}`)
                )}
              </span>
            ))}
            <span />
          </div>
        </div>
      )}
      <div className={style.stations}>
        {error && (
          <div className={style.message} role="alert">
            <strong>{t('radio.offline.title')}</strong>
            <span>{t('radio.offline.text')}</span>
            <small>{t('radio.error', { error })}</small>
            <button className={style.loadMore} type="button" onClick={() => search({ ...query, offset })}>
              {t('radio.retry')}
            </button>
          </div>
        )}
        {loading && (
          <div className={style.message} role="status">
            {t('radio.loading')}
          </div>
        )}
        {!loading && !error && stations.length === 0 && (
          <div className={style.message} role="status">
            {t('radio.empty')}
          </div>
        )}
        {stations.map((station) => (
          <div
            key={station.uuid}
            className={classNames(style.station, { [style.current]: station.uuid === currentStation })}
            onDoubleClick={() => play(station)}
          >
            <button type="button" className={style.playButton} aria-label={t('player.playOf', { title: station.name })} onClick={() => play(station)}>
              <PlayIcon size={'14px'} />
            </button>
            <span className={style.name} title={missingTitle(station)}>
              <StationLogo uuid={station.uuid} hasLogo={station.hasLogo} className={style.logo} />
              <span className={classNames(style.nameText, { [style.unplayable]: missingTitle(station) !== undefined })}>{station.name}</span>
              {warningOf(station) && (
                <span className={style.health} role="img" aria-label={warningOf(station)} title={warningOf(station)}>
                  <WarningIcon size="14px" aria-hidden />
                </span>
              )}
            </span>
            <span className={style.genres}>{genresOf(station)}</span>
            <span>
              {station.codec && (
                <span className={classNames(style.pill, { [style.lossless]: station.codec.toUpperCase() === 'FLAC' })}>{station.codec.toUpperCase()}</span>
              )}
            </span>
            <span className={style.right}>{station.bitrate || <span title={t('radio.bitrateUnknown')}>—</span>}</span>
            <span className={style.right}>{station.plays?.toLocaleString() ?? <span title={t('radio.playsUnknown')}>—</span>}</span>
            <span className={style.country}>{station.country}</span>
            {renderFavourite(stationFavourite(station), style.favourite)}
          </div>
        ))}
        <div className={style.message}>{t('radio.source')}</div>
        {hasMore && !loading && (
          <button className={style.loadMore} type="button" onClick={() => search({ ...query, offset: offset + radioPageSize })}>
            {t('radio.loadMore')}
          </button>
        )}
      </div>
    </div>
  );
};

export default RadioStations;
