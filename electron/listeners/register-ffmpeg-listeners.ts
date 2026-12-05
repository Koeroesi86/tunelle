import { BrowserWindow, dialog, ipcMain } from 'electron';
import type { OpenDialogOptions, WebContents } from 'electron';
import { z } from 'zod';
import { clearFfmpegRecords, chooseFfmpegPath, resetFfmpegPath, setUseRuntime } from '../services/ffmpeg/ffmpeg-state';
import { ffmpegStatus } from '../services/ffmpeg/ffmpeg-status';
import { missingCodecDecoders } from '../services/ffmpeg/missing-decoders';
import { getMainTranslator } from '../language';
import { logError } from '../utils/log-error';
import { sendIfAlive } from '../utils/send-if-alive';

const sendMissing = (sender: WebContents) => missingCodecDecoders().then((codecs) => sendIfAlive(sender, 'MISSING_DECODERS', { codecs }));

/** The settings get the status, and the library the codecs that no decoder plays, as a change of the binary changes both */
const sendStatus = async (sender: WebContents) => {
  await ffmpegStatus().then((status) => sendIfAlive(sender, 'FFMPEG_STATUS', status));
  await sendMissing(sender);
};

/** The settings ask for the status, and for the dialog that chooses the binary; the path comes from the dialog of this process, the page never sends one. See docs/app/custom-ffmpeg.md */
const registerFfmpegListeners = () => {
  ipcMain.on('FFMPEG_GET_STATUS', (event) => {
    sendStatus(event.sender).catch(logError);
  });

  ipcMain.on('FFMPEG_GET_MISSING', (event) => {
    sendMissing(event.sender).catch(logError);
  });

  ipcMain.on('FFMPEG_CHOOSE', (event) => {
    const options: OpenDialogOptions = { title: getMainTranslator().t('ffmpeg.chooseTitle'), properties: ['openFile'] };
    const window = BrowserWindow.fromWebContents(event.sender);
    (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options))
      .then(({ canceled, filePaths: [file] }) => {
        if (!canceled && file) chooseFfmpegPath(file);
        return sendStatus(event.sender);
      })
      .catch(logError);
  });

  ipcMain.on('FFMPEG_RESET', (event) => {
    resetFfmpegPath();
    sendStatus(event.sender).catch(logError);
  });

  ipcMain.on('FFMPEG_SET_RUNTIME', (event, enabled: unknown) => {
    const parsed = z.boolean().safeParse(enabled);
    if (parsed.success) setUseRuntime(parsed.data);
    sendStatus(event.sender).catch(logError);
  });

  ipcMain.on('FFMPEG_CLEAR_RECORDS', (event) => {
    clearFfmpegRecords();
    sendStatus(event.sender).catch(logError);
  });
};

export default registerFfmpegListeners;
