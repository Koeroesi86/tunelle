import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainEvent } from 'electron';
import registerFfmpegListeners from './register-ffmpeg-listeners';
import { chooseFfmpegPath, clearFfmpegRecords, resetFfmpegPath, setUseRuntime } from '../services/ffmpeg/ffmpeg-state';
import { detectedFfmpeg, detectFfmpegs } from '../services/ffmpeg/ffmpeg-detect';
import { ffmpegStatus } from '../services/ffmpeg/ffmpeg-status';
import { missingCodecDecoders } from '../services/ffmpeg/missing-decoders';
import rescanLibrary from '../library/scan/rescan-library';

type Listener = (event: IpcMainEvent, payload?: unknown) => void;

const listeners = new Map<string, Listener>();
const showOpenDialog = vi.hoisted(() => vi.fn());
const fromWebContents = vi.hoisted(() => vi.fn());
const openExternal = vi.hoisted(() => vi.fn());
const writeText = vi.hoisted(() => vi.fn());

vi.mock('electron', () => ({
  ipcMain: { on: (channel: string, listener: Listener) => listeners.set(channel, listener) },
  dialog: { showOpenDialog },
  shell: { openExternal },
  clipboard: { writeText },
  BrowserWindow: { fromWebContents },
}));
vi.mock('../services/ffmpeg/ffmpeg-state', () => ({
  chooseFfmpegPath: vi.fn(),
  resetFfmpegPath: vi.fn(),
  clearFfmpegRecords: vi.fn(),
  setUseRuntime: vi.fn(),
}));
vi.mock('../services/ffmpeg/ffmpeg-detect', () => ({ detectFfmpegs: vi.fn(), detectedFfmpeg: vi.fn() }));
vi.mock('../services/ffmpeg/ffmpeg-status', () => ({ ffmpegStatus: vi.fn() }));
vi.mock('../services/ffmpeg/missing-decoders', () => ({ missingCodecDecoders: vi.fn() }));
vi.mock('../library/scan/rescan-library', () => ({ default: vi.fn() }));
vi.mock('../language', () => ({ getMainTranslator: () => ({ t: (key: string) => key }) }));
vi.mock('../utils/log-error', () => ({ logError: vi.fn() }));

const status = { usable: true, added: [], records: [], fromEnvironment: false, store: false };

describe('registerFfmpegListeners', () => {
  const send = vi.fn();
  const event = { sender: { send, isDestroyed: () => false } } as unknown as IpcMainEvent;
  const run = async (channel: string, payload?: unknown) => {
    listeners.get(channel)?.(event, payload);
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(ffmpegStatus).mockResolvedValue(status);
    vi.mocked(missingCodecDecoders).mockResolvedValue({ AAC: ['aac'] });
    fromWebContents.mockReturnValue(undefined);
    openExternal.mockResolvedValue(undefined);
    registerFfmpegListeners();
  });

  it('sends the status that the page asks for', async () => {
    await run('FFMPEG_GET_STATUS');

    expect(send).toHaveBeenCalledWith('FFMPEG_STATUS', status);
  });

  it('sends the codecs that no decoder plays when the library asks, and again with the status', async () => {
    await run('FFMPEG_GET_MISSING');
    expect(send).toHaveBeenCalledWith('MISSING_DECODERS', { codecs: { AAC: ['aac'] } });

    send.mockClear();
    await run('FFMPEG_RESET');
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith('MISSING_DECODERS', { codecs: { AAC: ['aac'] } }));
  });

  it('keeps the file that the dialog of this process gives, and ignores a payload of the page', async () => {
    // in a Flatpak a file of `/usr` is one of the host
    vi.stubEnv('FLATPAK_ID', '');
    showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/usr/bin/ffmpeg'] });
    await run('FFMPEG_CHOOSE');

    expect(chooseFfmpegPath).toHaveBeenCalledWith('/usr/bin/ffmpeg', false);
    expect(showOpenDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'ffmpeg.chooseTitle', properties: ['openFile'] }));
  });

  it('keeps nothing when the dialog is cancelled', async () => {
    showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
    await run('FFMPEG_CHOOSE');

    expect(chooseFfmpegPath).not.toHaveBeenCalled();
  });

  it('sends what the search found, and keeps the one that is chosen by its number', async () => {
    const detected = [{ path: '/usr/bin/ffmpeg', usable: true, added: [] }];
    vi.mocked(detectFfmpegs).mockResolvedValue({ detected });
    await run('FFMPEG_DETECT');
    expect(send).toHaveBeenCalledWith('FFMPEG_DETECTED', { detected });

    vi.mocked(detectedFfmpeg).mockImplementation((index) => (index === 0 ? { path: '/usr/bin/ffmpeg', host: true } : undefined));
    await run('FFMPEG_CHOOSE_DETECTED', 0);
    expect(chooseFfmpegPath).toHaveBeenCalledWith('/usr/bin/ffmpeg', true);
  });

  it('opens the download page of ffmpeg, a fixed address that the page does not choose', () => {
    listeners.get('FFMPEG_OPEN_DOWNLOAD')?.(event, 'https://evil.example');

    expect(openExternal).toHaveBeenCalledExactlyOnceWith('https://ffmpeg.org/download.html');
  });

  it('opens no page in the Store build, which does not offer to download an ffmpeg', () => {
    vi.stubGlobal('process', Object.assign(Object.create(process), { windowsStore: true }));
    listeners.get('FFMPEG_OPEN_DOWNLOAD')?.(event);
    vi.unstubAllGlobals();

    expect(openExternal).not.toHaveBeenCalled();
  });

  it('copies the command of the host permission, never a text of the page', () => {
    vi.stubEnv('FLATPAK_ID', 'org.example.App');
    listeners.get('FFMPEG_COPY_HOST_COMMAND')?.(event, 'rm -rf /');

    expect(writeText).toHaveBeenCalledExactlyOnceWith('flatpak override --user --talk-name=org.freedesktop.Flatpak org.example.App');
  });

  it('chooses nothing for a number that the search did not give or a path of the page', async () => {
    vi.mocked(detectedFfmpeg).mockReturnValue(undefined);
    await run('FFMPEG_CHOOSE_DETECTED', 7);
    send.mockClear();
    await run('FFMPEG_CHOOSE_DETECTED', '/etc/passwd');

    expect(chooseFfmpegPath).not.toHaveBeenCalled();
  });

  it('resets the path', async () => {
    await run('FFMPEG_RESET');

    expect(resetFfmpegPath).toHaveBeenCalled();
  });

  it('scans the library completely when the change gives a codec a decoder, and not otherwise', async () => {
    vi.mocked(missingCodecDecoders)
      .mockResolvedValueOnce({ AAC: ['aac'], TAK: ['tak'] })
      .mockResolvedValue({ AAC: ['aac'] });
    await run('FFMPEG_RESET');
    await vi.waitFor(() => expect(rescanLibrary).toHaveBeenCalledWith(event.sender, true));

    vi.mocked(rescanLibrary).mockClear();
    vi.mocked(missingCodecDecoders).mockResolvedValue({ AAC: ['aac'] });
    await run('FFMPEG_RESET');
    await vi.waitFor(() => expect(missingCodecDecoders).toHaveBeenCalled());
    expect(rescanLibrary).not.toHaveBeenCalled();

    // a codec that loses its decoder: the tracks stay in the library, marked, so there is nothing to scan
    vi.mocked(missingCodecDecoders)
      .mockResolvedValueOnce({ AAC: ['aac'] })
      .mockResolvedValue({ AAC: ['aac'], TAK: ['tak'] });
    await run('FFMPEG_RESET');
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith('MISSING_DECODERS', { codecs: { AAC: ['aac'], TAK: ['tak'] } }));
    // the comparison after the status is a few promises later
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(rescanLibrary).not.toHaveBeenCalled();
  });

  it('sets the runtime switch from a boolean and ignores anything else', async () => {
    await run('FFMPEG_SET_RUNTIME', false);
    expect(setUseRuntime).toHaveBeenCalledWith(false);

    send.mockClear();
    await run('FFMPEG_SET_RUNTIME', '/etc/passwd');
    expect(setUseRuntime).toHaveBeenCalledTimes(1);
  });

  it('clears the records', async () => {
    await run('FFMPEG_CLEAR_RECORDS');

    expect(clearFfmpegRecords).toHaveBeenCalled();
  });
});
