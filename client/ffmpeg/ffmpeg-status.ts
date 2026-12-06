import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { detectedFfmpegSchema, ffmpegStatusSchema, type DetectedFfmpeg, type FfmpegStatus } from '@shared/ffmpeg/schema';
import { getBackend } from '../backend/backend';

const listeners = new Set<(status: FfmpegStatus) => void>();
const detectedListeners = new Set<(detected: DetectedFfmpeg[]) => void>();
let listening = false;

/** The backend has no way to stop listening, so the channel is listened to once and the components subscribe here */
const listen = () => {
  if (listening) return;
  listening = true;
  getBackend().on('FFMPEG_STATUS', (payload) => {
    const status = ffmpegStatusSchema.safeParse(payload);
    if (status.success) listeners.forEach((listener) => listener(status.data));
  });
  getBackend().on('FFMPEG_DETECTED', (payload) => {
    const found = z.object({ detected: z.array(detectedFfmpegSchema) }).safeParse(payload);
    if (found.success) detectedListeners.forEach((listener) => listener(found.data.detected));
  });
};

/** The status of the custom ffmpeg of the main process, and what the page can ask of it: the page never sends a path, the main process opens the dialog */
export const useFfmpegStatus = () => {
  const [status, setStatus] = useState<FfmpegStatus | undefined>(undefined);
  const [detected, setDetected] = useState<DetectedFfmpeg[] | undefined>(undefined);

  useEffect(() => {
    listen();
    listeners.add(setStatus);
    detectedListeners.add(setDetected);
    getBackend().send('FFMPEG_GET_STATUS');
    return () => {
      listeners.delete(setStatus);
      detectedListeners.delete(setDetected);
    };
  }, []);

  const detect = useCallback(() => getBackend().send('FFMPEG_DETECT'), []);

  return {
    status,
    detected,
    detect,
    chooseDetected: (index: number) => getBackend().send('FFMPEG_CHOOSE_DETECTED', index),
    openDownload: () => getBackend().send('FFMPEG_OPEN_DOWNLOAD'),
    copyCommand: () => getBackend().send('FFMPEG_COPY_HOST_COMMAND'),
    choose: () => getBackend().send('FFMPEG_CHOOSE'),
    reset: () => getBackend().send('FFMPEG_RESET'),
    clearRecords: () => getBackend().send('FFMPEG_CLEAR_RECORDS'),
    setRuntime: (enabled: boolean) => getBackend().send('FFMPEG_SET_RUNTIME', enabled),
  };
};
