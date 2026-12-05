import { useEffect, useState } from 'react';
import { ffmpegStatusSchema, type FfmpegStatus } from '@shared/ffmpeg/schema';
import { getBackend } from '../backend/backend';

const listeners = new Set<(status: FfmpegStatus) => void>();
let listening = false;

/** The backend has no way to stop listening, so the channel is listened to once and the components subscribe here */
const listen = () => {
  if (listening) return;
  listening = true;
  getBackend().on('FFMPEG_STATUS', (payload) => {
    const status = ffmpegStatusSchema.safeParse(payload);
    if (status.success) listeners.forEach((listener) => listener(status.data));
  });
};

/** The status of the custom ffmpeg of the main process, and what the page can ask of it: the page never sends a path, the main process opens the dialog */
export const useFfmpegStatus = () => {
  const [status, setStatus] = useState<FfmpegStatus | undefined>(undefined);

  useEffect(() => {
    listen();
    listeners.add(setStatus);
    getBackend().send('FFMPEG_GET_STATUS');
    return () => void listeners.delete(setStatus);
  }, []);

  return {
    status,
    choose: () => getBackend().send('FFMPEG_CHOOSE'),
    reset: () => getBackend().send('FFMPEG_RESET'),
    clearRecords: () => getBackend().send('FFMPEG_CLEAR_RECORDS'),
    setRuntime: (enabled: boolean) => getBackend().send('FFMPEG_SET_RUNTIME', enabled),
  };
};
