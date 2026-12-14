import { connect } from 'react-redux';
import type { Dispatch } from 'redux';
import type { RootState } from '../../../redux/reducers';
import type { AppAction } from '../../../redux/types';
import NativeEngine from '../../../components/settings/native-engine/NativeEngine';

const mapState = ({ uiState: { nativeEngine, bitPerfect } }: RootState) => ({ enabled: nativeEngine, bitPerfect });

const mapDispatch = (dispatch: Dispatch<AppAction>) => ({
  toggle: () => dispatch({ type: 'TOGGLE_NATIVE_ENGINE', payload: {} }),
  toggleBitPerfect: () => dispatch({ type: 'TOGGLE_BIT_PERFECT', payload: {} }),
});

export default connect(mapState, mapDispatch)(NativeEngine);
