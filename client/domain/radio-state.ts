import type { RadioOption, RadioQuery, RadioStation, RadioTag } from '@shared/types/radio';

/** What the radio page shows: the search, the loaded page of the stations and the options to filter by */
export interface RadioState {
  /** The filters and the sort of the list, the page is apart */
  query: RadioQuery;
  /** Where the loaded page of the stations starts */
  offset: number;
  /** Whether the directory may have stations after the loaded page */
  hasMore: boolean;
  stations: RadioStation[];
  tags: RadioTag[];
  countries: RadioOption[];
  languages: RadioOption[];
  codecs: RadioOption[];
  loading: boolean;
  /** The station that was played last, for what needs more than the radio track knows of it */
  playing?: RadioStation;
  /** The stations that did not start when they were played last, for this run of the app */
  failed: string[];
  /** The stations of the searches that sent nothing when they were probed */
  unreachable: string[];
  error?: string;
}
