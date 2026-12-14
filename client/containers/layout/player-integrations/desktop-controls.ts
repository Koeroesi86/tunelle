import { getBackend } from '../../../backend/backend';

/** Whether the main process shows the media controls, so the page does not use navigator.mediaSession: on Linux always (MPRIS), on macOS and Windows with the native engine */
export const hasDesktopControls = (nativeEngine: boolean) => {
  const { mpris, engineControls } = getBackend().capabilities;

  return mpris || (engineControls && nativeEngine);
};
