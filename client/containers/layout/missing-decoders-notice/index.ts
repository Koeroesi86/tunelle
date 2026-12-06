import { connect } from 'react-redux';
import type { Dispatch } from 'redux';
import type { RootState } from '../../../redux/reducers';
import type { AppAction } from '../../../redux/types';
import MissingDecodersNotice from '../../../components/layout/missing-decoders-notice/MissingDecodersNotice';
import { customFfmpegId } from '../../../components/settings/custom-ffmpeg/custom-ffmpeg-id';

const mapState = ({ missingDecoders }: RootState) => ({ codecs: Object.keys(missingDecoders) });

const mapDispatch = (dispatch: Dispatch<AppAction>) => ({
  openSettings: () => {
    dispatch({ type: 'SET_TAB', payload: { tab: 'settings' } });
    // the settings are in the page already, hidden; the tile is scrolled to once they are shown
    requestAnimationFrame(() => document.getElementById(customFfmpegId)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  },
});

export default connect(mapState, mapDispatch)(MissingDecodersNotice);
