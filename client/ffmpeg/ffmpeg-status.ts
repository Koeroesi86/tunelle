import { useCallback, useEffect, useState } from 'react';
import { ffmpegDetectionSchema, ffmpegStatusSchema, type FfmpegDetection, type FfmpegStatus } from '@shared/ffmpeg/schema';
import { getBackend } from '../backend/backend';

const listeners = new Set<(status: FfmpegStatus) => void>();
const detectedListeners = new Set<(detection: FfmpegDetection) => void>();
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
    const detection = ffmpegDetectionSchema.safeParse(payload);
    if (detection.success) detectedListeners.forEach((listener) => listener(detection.data));
  });
};

/** The status of the custom ffmpeg of the main process, and what the page can ask of it: the page never sends a path, the main process opens the dialog */
export const useFfmpegStatus = () => {
  const [status, setStatus] = useState<FfmpegStatus | undefined>(undefined);
  const [detection, setDetection] = useState<FfmpegDetection | undefined>(undefined);

  useEffect(() => {
    listen();
    listeners.add(setStatus);
    detectedListeners.add(setDetection);
    getBackend().send('FFMPEG_GET_STATUS');
    return () => {
      listeners.delete(setStatus);
      detectedListeners.delete(setDetection);
    };
  }, []);

  const detect = useCallback(() => getBackend().send('FFMPEG_DETECT'), []);

  return {
    status,
    detected: detection?.detected,
    hostCommand: detection?.hostCommand,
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
