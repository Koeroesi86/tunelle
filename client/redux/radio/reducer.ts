import type { Reducer } from 'redux';
import type { RadioQuery, RadioStation } from '@shared/types/radio';
import { isSameRadioQuery, parseRadioQuery } from '@shared/types/radio-query';
import type { RadioState } from '../../domain/radio-state';
import { isAppAction } from '../types';

const initialState: RadioState = {
  query: {},
  offset: 0,
  hasMore: false,
  stations: [],
  tags: [],
  countries: [],
  languages: [],
  codecs: [],
  loading: false,
  failed: [],
  unreachable: [],
};

const splitOffset = ({ offset = 0, ...query }: RadioQuery) => ({ query, offset });

// a later page lists what the earlier ones did not, the order of the directory can move between two requests
const append = (stations: RadioStation[], more: RadioStation[]) => [
  ...stations,
  ...more.filter(({ uuid }) => !stations.some((station) => station.uuid === uuid)),
];

const without = (uuids: string[], removed: string[]) => uuids.filter((uuid) => !removed.includes(uuid));

const reducer: Reducer<RadioState> = (state = initialState, action) => {
  if (!isAppAction(action)) return state;

  switch (action.type) {
    case 'SEARCH_RADIO':
      return { ...state, ...splitOffset(action.payload.query), loading: true, error: undefined };
    case 'RADIO_STATIONS': {
      const { query, offset } = splitOffset(action.payload.query);
      const { stations, hasMore = false, error } = action.payload;
      // the answer of a search that was replaced in the meantime is dropped
      return !isSameRadioQuery(query, state.query) || offset !== state.offset
        ? state
        : // a failed next page keeps the loaded ones and can be asked for again
          { ...state, stations: offset > 0 ? append(state.stations, stations) : stations, hasMore: error ? offset > 0 : hasMore, error, loading: false };
    }
    // the saved filters and sort are the ones the list opens with
    case 'RESTORE_SETTINGS':
      return 'radioQuery' in action.payload.settings ? { ...state, query: parseRadioQuery(action.payload.settings.radioQuery), offset: 0 } : state;
    case 'PLAY_RADIO_STATION':
      return { ...state, playing: action.payload.station };
    case 'RADIO_STREAM_FAILED':
      return { ...state, failed: [...new Set([...state.failed, action.payload.uuid])] };
    // the sample rate is read from the audio, so the station plays again
    case 'RADIO_STREAM_RATE': {
      const { uuid } = action.payload;
      return state.failed.includes(uuid) || state.unreachable.includes(uuid)
        ? { ...state, failed: without(state.failed, [uuid]), unreachable: without(state.unreachable, [uuid]) }
        : state;
    }
    // an answer to a probe does not say that the station can be decoded, so it leaves the failed ones as they are
    case 'RADIO_PROBED': {
      const { reachable, unreachable } = action.payload;
      return { ...state, unreachable: [...new Set([...without(state.unreachable, reachable), ...unreachable])] };
    }
    case 'RADIO_TAGS_LOADED':
      return { ...state, tags: action.payload.tags };
    case 'RADIO_OPTIONS_LOADED':
      return { ...state, [action.payload.kind]: action.payload.options };
    default:
      return state;
  }
};

export default reducer;
