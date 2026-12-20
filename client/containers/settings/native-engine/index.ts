import { connect } from 'react-redux';
import type { Dispatch } from 'redux';
import type { RootState } from '../../../redux/reducers';
import type { AppAction } from '../../../redux/types';
import NativeEngine from '../../../components/settings/native-engine/NativeEngine';
import { playsWithEngine } from '../../../audio/native-engine';
import { getBackend } from '../../../backend/backend';

const mapState = ({ uiState: { nativeEngine, bitPerfect } }: RootState) => ({
  enabled: playsWithEngine(nativeEngine),
  missing: getBackend().capabilities.engineMissing,
  flatpak: getBackend().capabilities.flatpak,
  bitPerfect,
});

const mapDispatch = (dispatch: Dispatch<AppAction>) => ({
  toggle: () => dispatch({ type: 'TOGGLE_NATIVE_ENGINE', payload: {} }),
  toggleBitPerfect: () => dispatch({ type: 'TOGGLE_BIT_PERFECT', payload: {} }),
});

export default connect(mapState, mapDispatch)(NativeEngine);
