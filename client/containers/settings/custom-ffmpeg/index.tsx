import CustomFfmpeg from '../../../components/settings/custom-ffmpeg/CustomFfmpeg';
import { useFfmpegStatus } from '../../../ffmpeg/ffmpeg-status';

/** The custom ffmpeg settings, with the status of the main process and the actions that it takes */
const CustomFfmpegContainer = () => <CustomFfmpeg {...useFfmpegStatus()} />;

export default CustomFfmpegContainer;
