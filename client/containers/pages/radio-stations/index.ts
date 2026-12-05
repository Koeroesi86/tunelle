import { connect } from 'react-redux';
import type { Dispatch } from 'redux';
import type { RadioQuery, RadioStation } from '@shared/types/radio';
import type { RootState } from '../../../redux/reducers';
import type { AppAction } from '../../../redux/types';
import { radioUuidOf } from '../../../domain/radio-track';
import { renderFavourite } from '../../ui/render-favourite';
import RadioStations from '../../../components/pages/radio-stations/RadioStations';

const mapState = (state: RootState) => ({
  radio: state.radio,
  missingDecoders: state.missingDecoders,
  currentStation: state.uiState.currentSong ? radioUuidOf(state.uiState.currentSong.path) : undefined,
});

const mapDispatch = (dispatch: Dispatch<AppAction>) => ({
  search: (query: RadioQuery) => dispatch({ type: 'SEARCH_RADIO', payload: { query } }),
  loadTags: () => dispatch({ type: 'LOAD_RADIO_TAGS', payload: {} }),
  loadOptions: () => dispatch({ type: 'LOAD_RADIO_OPTIONS', payload: {} }),
  renderFavourite,
  play: (station: RadioStation) => dispatch({ type: 'PLAY_RADIO_STATION', payload: { station } }),
});

export default connect(mapState, mapDispatch)(RadioStations);
