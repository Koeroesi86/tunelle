import { connect } from 'react-redux';
import type { ConnectedProps } from 'react-redux';
import type { Dispatch } from 'redux';
import type { RootState } from '../../../redux/reducers';
import type { AppAction } from '../../../redux/types';
import { fetchTrackFormat } from '../../../services/library-api';
import AudioComponent from '../../../components/layout/audio-component/AudioComponent';
import type { OutputDevice } from '../../../audio/output-device';
import EngineAudioComponent from '../../../components/layout/audio-component/EngineAudioComponent';
import { listenToEngine, sendEngineCommand } from '../../../audio/engine';
import { Audio } from '../../../audio/context';
import { playsWithEngine } from '../../../audio/native-engine';

const mapState = (state: RootState) => ({
  currentSong: state.uiState.currentSong,
  isPlaying: state.uiState.isPlaying,
  // not while it plays, as the position changes a few times a second
  pausedAt: state.uiState.isPlaying ? undefined : state.uiState.currentTime,
  upNext: state.uiState.upNext,
  cutShort: state.uiState.cutShort,
  loudnessStatus: state.uiState.loudnessStatus,
  volume: state.uiState.volume,
  equalizer: state.uiState.equalizer,
  normalization: state.uiState.normalization,
  outputDevice: state.uiState.outputDevice,
  devices: state.uiState.outputDevices,
  nativeEngine: playsWithEngine(state.uiState.nativeEngine),
  bitPerfect: playsWithEngine(state.uiState.nativeEngine) && state.uiState.bitPerfect,
});

const mapDispatch = (dispatch: Dispatch<AppAction>) => ({
  trackEnded: () => dispatch({ type: 'TRACK_ENDED', payload: {} }),
  stopPlaying: () => dispatch({ type: 'SET_PLAYING', payload: { isPlaying: false } }),
  keepPosition: (currentTime: number) => dispatch({ type: 'KEEP_POSITION', payload: { currentTime } }),
  readFormat: fetchTrackFormat,
  setOutputDevices: (devices: OutputDevice[]) => dispatch({ type: 'OUTPUT_DEVICES_LOADED', payload: { devices } }),
});

const connector = connect(mapState, mapDispatch);

const ContextualAudioComponent = ({ nativeEngine, ...props }: ConnectedProps<typeof connector>) => (
  <Audio.Consumer>
    {({
      connectNode,
      connectStandbyNode,
      activateNode,
      releaseElements,
      setNormalization,
      setOutputDevice,
      addOutputChangeListener,
      removeOutputChangeListener,
      setTransport,
    }) =>
      nativeEngine ? (
        <EngineAudioComponent {...props} send={sendEngineCommand} listen={listenToEngine} setTransport={setTransport} />
      ) : (
        <AudioComponent
          {...props}
          connectNode={connectNode}
          connectStandbyNode={connectStandbyNode}
          activateNode={activateNode}
          releaseElements={releaseElements}
          setNormalization={setNormalization}
          setOutputDevice={setOutputDevice}
          addOutputChangeListener={addOutputChangeListener}
          removeOutputChangeListener={removeOutputChangeListener}
        />
      )
    }
  </Audio.Consumer>
);

export default connector(ContextualAudioComponent);
