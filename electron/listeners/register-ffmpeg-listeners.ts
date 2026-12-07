import { BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron';
import { hostPermissionCommand } from '@shared/ffmpeg/host-permission';
import type { OpenDialogOptions, WebContents } from 'electron';
import { z } from 'zod';
import { clearFfmpegRecords, chooseFfmpegPath, resetFfmpegPath, setUseRuntime } from '../services/ffmpeg/ffmpeg-state';
import { detectedFfmpeg, detectFfmpegs } from '../services/ffmpeg/ffmpeg-detect';
import { chosenFfmpeg } from '../services/ffmpeg/host-path';
import { ffmpegStatus } from '../services/ffmpeg/ffmpeg-status';
import { missingCodecDecoders } from '../services/ffmpeg/missing-decoders';
import rescanLibrary from '../library/scan/rescan-library';
import { getMainTranslator } from '../language';
import { logError } from '../utils/log-error';
import { sendIfAlive } from '../utils/send-if-alive';

const sendMissing = (sender: WebContents) => missingCodecDecoders().then((codecs) => sendIfAlive(sender, 'MISSING_DECODERS', { codecs }));

/** The settings get the status, and the library the codecs that no decoder plays, as a change of the binary changes both */
const sendStatus = async (sender: WebContents) => {
  await ffmpegStatus().then((status) => sendIfAlive(sender, 'FFMPEG_STATUS', status));
  await sendMissing(sender);
};

/** Applies a change of the binary or the runtime switch; when it gives a codec a decoder, the library is scanned completely, as the files of it were left out before. See docs/app/custom-ffmpeg.md */
const applyChange = async (sender: WebContents, change: () => void) => {
  const before = Object.keys(await missingCodecDecoders());
  change();
  await sendStatus(sender);
  const after = Object.keys(await missingCodecDecoders());
  if (before.some((codec) => !after.includes(codec))) await rescanLibrary(sender, true);
};

const downloadUrl = 'https://ffmpeg.org/download.html';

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
      .then(async ({ canceled, filePaths: [file] }) => {
        if (canceled || !file) return sendStatus(event.sender);
        const { path, host } = await chosenFfmpeg(file);
        return applyChange(event.sender, () => chooseFfmpegPath(path, host));
      })
      .catch(logError);
  });

  ipcMain.on('FFMPEG_DETECT', (event) => {
    detectFfmpegs()
      .then((detected) => sendIfAlive(event.sender, 'FFMPEG_DETECTED', { detected }))
      .catch(logError);
  });

  // a fixed address, the renderer does not choose what is opened
  // the Store build does not offer to download an ffmpeg (policy 10.2.3), see docs/release/microsoft-store.md
  ipcMain.on('FFMPEG_OPEN_DOWNLOAD', () => {
    if (process.windowsStore) return;
    shell.openExternal(downloadUrl).catch(logError);
  });

  // the text is made here, the page can not put its own on the clipboard of the user
  ipcMain.on('FFMPEG_COPY_HOST_COMMAND', () => {
    clipboard.writeText(hostPermissionCommand(process.env.FLATPAK_ID));
  });

  ipcMain.on('FFMPEG_CHOOSE_DETECTED', (event, index: unknown) => {
    const parsed = z.number().int().nonnegative().safeParse(index);
    const program = parsed.success ? detectedFfmpeg(parsed.data) : undefined;
    applyChange(event.sender, () => (program ? chooseFfmpegPath(program.path, program.host) : undefined)).catch(logError);
  });

  ipcMain.on('FFMPEG_RESET', (event) => {
    applyChange(event.sender, resetFfmpegPath).catch(logError);
  });

  ipcMain.on('FFMPEG_SET_RUNTIME', (event, enabled: unknown) => {
    const parsed = z.boolean().safeParse(enabled);
    applyChange(event.sender, () => (parsed.success ? setUseRuntime(parsed.data) : undefined)).catch(logError);
  });

  ipcMain.on('FFMPEG_CLEAR_RECORDS', (event) => {
    clearFfmpegRecords();
    sendStatus(event.sender).catch(logError);
  });
};

export default registerFfmpegListeners;
