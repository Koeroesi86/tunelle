import type { ComponentProps } from 'react';
import { connect } from 'react-redux';
import type { Dispatch } from 'redux';
import type { RootState } from '../../../redux/reducers';
import type { AppAction } from '../../../redux/types';
import About from '../../../components/pages/about/About';
import FfmpegSettingsContainer from './ffmpeg-settings';

const mapState = ({ update, uiState: { isPlaying } }: RootState) => ({ update, isPlaying });

const mapDispatch = (dispatch: Dispatch<AppAction>) => ({
  check: () => dispatch({ type: 'CHECK_FOR_UPDATES' }),
  confirmMetered: () => dispatch({ type: 'CONFIRM_METERED_UPDATE' }),
  cancelMetered: () => dispatch({ type: 'CANCEL_METERED_UPDATE' }),
  setAllowMetered: (enabled: boolean) => dispatch({ type: 'SET_ALLOW_METERED_UPDATES', payload: { enabled } }),
  install: () => dispatch({ type: 'INSTALL_UPDATE' }),
  setAutomatic: (enabled: boolean) => dispatch({ type: 'SET_AUTOMATIC_UPDATES', payload: { enabled } }),
  openReleases: () => dispatch({ type: 'OPEN_RELEASES' }),
  openFfmpegNotice: () => dispatch({ type: 'OPEN_FFMPEG_NOTICE' }),
  openSponsorPage: () => dispatch({ type: 'OPEN_SPONSOR_PAGE' }),
});

const AboutPage = (props: Omit<ComponentProps<typeof About>, 'ffmpegSettings'>) => <About {...props} ffmpegSettings={<FfmpegSettingsContainer />} />;

export default connect(mapState, mapDispatch)(AboutPage);
