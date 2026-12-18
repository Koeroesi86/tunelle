import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrowserWindow, dialog, shell } from 'electron';
import type { IpcMainEvent } from 'electron';
import type { ListenerContext } from './listener-context';
import registerLibraryListeners from './register-library-listeners';
import addFoldersToLibrary from '../library/scan/add-folders-to-library';
import removeFolderFromLibrary from '../library/scan/remove-folder-from-library';
import rescanLibrary from '../library/scan/rescan-library';
import openLibraryPath from '../utils/open-library-path';
import checkFolders from '../library/scan/check-folders';
import pickFolders from '../utils/pick-folders';
import { fakeDatabase } from '../test-fake-database';

type Listener = (event: IpcMainEvent, payload?: unknown) => void;

const listeners = new Map<string, Listener>();

vi.mock('electron', () => ({
  ipcMain: { on: (channel: string, listener: Listener) => listeners.set(channel, listener) },
  BrowserWindow: { fromWebContents: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: { openPath: vi.fn() },
}));
vi.mock('../library/scan/add-folders-to-library', () => ({ default: vi.fn() }));
vi.mock('../library/scan/remove-folder-from-library', () => ({ default: vi.fn() }));
vi.mock('../library/scan/rescan-library', () => ({ default: vi.fn() }));
vi.mock('../library/scan/check-folders', () => ({ default: vi.fn() }));
vi.mock('../utils/open-library-path', () => ({ default: vi.fn() }));
vi.mock('../utils/pick-folders', () => ({ default: vi.fn() }));
vi.mock('../language', () => ({ getMainTranslator: () => ({ t: (key: string) => key }) }));

describe('registerLibraryListeners', () => {
  const database = fakeDatabase();
  const event = { sender: {} } as IpcMainEvent;
  const send = (channel: string, payload?: unknown) => listeners.get(channel)?.(event, payload);

  beforeEach(() => {
    [addFoldersToLibrary, removeFolderFromLibrary, checkFolders, openLibraryPath, pickFolders].forEach((call) => vi.mocked(call).mockResolvedValue(undefined));
    registerLibraryListeners({ database } as ListenerContext);
  });

  afterEach(() => {
    vi.resetAllMocks();
    vi.restoreAllMocks();
  });

  it.each([
    ['ADD_FOLDERS_TO_LIBRARY', addFoldersToLibrary, ['/music']],
    ['REMOVE_FOLDER_FROM_LIBRARY', removeFolderFromLibrary, '/music'],
  ])('hands the message of %s to the library', (channel, call, payload) => {
    send(channel, payload);

    expect(call).toHaveBeenCalledWith(database, payload, event.sender);
  });

  it.each([
    [{ forced: true }, true],
    [{ forced: 'yes' }, false],
    [undefined, false],
  ])('rescans on the message %j, forced only when it says so', (payload, forced) => {
    send('RESCAN_LIBRARY', payload);

    expect(rescanLibrary).toHaveBeenCalledWith(event.sender, forced);
  });

  it('checks the folders', () => {
    send('CHECK_FOLDERS');

    expect(checkFolders).toHaveBeenCalledWith(database, event.sender);
  });

  it('opens a path of the library with the shell', async () => {
    send('OPEN_LIBRARY_PATH', '/music/a');
    expect(openLibraryPath).toHaveBeenCalledWith(database, '/music/a', expect.any(Function));

    await vi.mocked(openLibraryPath).mock.calls[0][2]('/music/a');

    expect(shell.openPath).toHaveBeenCalledWith('/music/a');
  });

  const options = { title: 'folders.pick', properties: ['openDirectory', 'multiSelections'] };
  const window = {} as BrowserWindow;

  it.each([
    ['over the window that asked', window, [window, options]],
    ['on its own without a window', null, [options]],
  ])('shows the folder dialog %s', async (_name, found, shown) => {
    vi.mocked(BrowserWindow.fromWebContents).mockReturnValue(found);
    send('PICK_FOLDERS');
    expect(pickFolders).toHaveBeenCalledWith(database, event.sender, expect.any(Function));

    await vi.mocked(pickFolders).mock.calls[0][2]();

    expect(dialog.showOpenDialog).toHaveBeenCalledWith(...shown);
  });

  it.each([
    ['ADD_FOLDERS_TO_LIBRARY', addFoldersToLibrary],
    ['REMOVE_FOLDER_FROM_LIBRARY', removeFolderFromLibrary],
    ['CHECK_FOLDERS', checkFolders],
    ['PICK_FOLDERS', pickFolders],
    ['OPEN_LIBRARY_PATH', openLibraryPath],
  ])('logs a failure of %s', async (channel, call) => {
    const failure = new Error('failed');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(call).mockRejectedValue(failure);

    send(channel);

    await vi.waitFor(() => expect(logged).toHaveBeenCalledWith(failure));
  });
});
