import FfmpegSettings from '../../../components/pages/about/FfmpegSettings';
import { useFfmpegStatus } from '../../../ffmpeg/ffmpeg-status';

/** The custom ffmpeg settings, with the status of the main process and the actions that it takes */
const FfmpegSettingsContainer = () => <FfmpegSettings {...useFfmpegStatus()} />;

export default FfmpegSettingsContainer;
