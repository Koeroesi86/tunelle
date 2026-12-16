import { connect } from 'react-redux';
import type { Dispatch } from 'redux';
import { sendEngineCommand } from '../../../audio/engine';
import { playsWithEngine } from '../../../audio/native-engine';
import type { OutputDevice as Device } from '../../../audio/output-device';
import type { RootState } from '../../../redux/reducers';
import type { AppAction } from '../../../redux/types';
import OutputDevice from '../../../components/settings/output-device/OutputDevice';

// cpal does not tell of a plugged in device; with the audio elements, Chromium does
const refresh = () => sendEngineCommand({ cmd: 'devices' });

const mapState = (state: RootState) => ({
  device: state.uiState.outputDevice,
  devices: state.uiState.outputDevices,
  refresh: playsWithEngine(state.uiState.nativeEngine) ? refresh : undefined,
});

const mapDispatch = (dispatch: Dispatch<AppAction>) => ({
  setDevice: (device: Device | undefined) => dispatch({ type: 'SET_OUTPUT_DEVICE', payload: { device } }),
});

export default connect(mapState, mapDispatch)(OutputDevice);
