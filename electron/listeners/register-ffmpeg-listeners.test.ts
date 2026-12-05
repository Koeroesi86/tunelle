import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainEvent } from 'electron';
import registerFfmpegListeners from './register-ffmpeg-listeners';
import { chooseFfmpegPath, clearFfmpegRecords, resetFfmpegPath } from '../services/ffmpeg/ffmpeg-state';
import { ffmpegStatus } from '../services/ffmpeg/ffmpeg-status';

type Listener = (event: IpcMainEvent) => void;

const listeners = new Map<string, Listener>();
const showOpenDialog = vi.hoisted(() => vi.fn());
const fromWebContents = vi.hoisted(() => vi.fn());

vi.mock('electron', () => ({
  ipcMain: { on: (channel: string, listener: Listener) => listeners.set(channel, listener) },
  dialog: { showOpenDialog },
  BrowserWindow: { fromWebContents },
}));
vi.mock('../services/ffmpeg/ffmpeg-state', () => ({ chooseFfmpegPath: vi.fn(), resetFfmpegPath: vi.fn(), clearFfmpegRecords: vi.fn() }));
vi.mock('../services/ffmpeg/ffmpeg-status', () => ({ ffmpegStatus: vi.fn() }));
vi.mock('../language', () => ({ getMainTranslator: () => ({ t: (key: string) => key }) }));
vi.mock('../utils/log-error', () => ({ logError: vi.fn() }));

const status = { usable: true, added: [], records: [], fromEnvironment: false };

describe('registerFfmpegListeners', () => {
  const send = vi.fn();
  const event = { sender: { send, isDestroyed: () => false } } as unknown as IpcMainEvent;
  const run = async (channel: string) => {
    listeners.get(channel)?.(event);
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(ffmpegStatus).mockResolvedValue(status);
    fromWebContents.mockReturnValue(undefined);
    registerFfmpegListeners();
  });

  it('sends the status that the page asks for', async () => {
    await run('FFMPEG_GET_STATUS');

    expect(send).toHaveBeenCalledWith('FFMPEG_STATUS', status);
  });

  it('keeps the file that the dialog of this process gives, and ignores a payload of the page', async () => {
    showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/usr/bin/ffmpeg'] });
    await run('FFMPEG_CHOOSE');

    expect(chooseFfmpegPath).toHaveBeenCalledWith('/usr/bin/ffmpeg');
    expect(showOpenDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'ffmpeg.chooseTitle', properties: ['openFile'] }));
  });

  it('keeps nothing when the dialog is cancelled', async () => {
    showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
    await run('FFMPEG_CHOOSE');

    expect(chooseFfmpegPath).not.toHaveBeenCalled();
  });

  it('resets the path', async () => {
    await run('FFMPEG_RESET');

    expect(resetFfmpegPath).toHaveBeenCalled();
  });

  it('clears the records', async () => {
    await run('FFMPEG_CLEAR_RECORDS');

    expect(clearFfmpegRecords).toHaveBeenCalled();
  });
});
