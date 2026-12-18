import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListenerContext } from './listener-context';
import registerPlaylistDownload from './register-playlist-download';

type Download = (event: { preventDefault: () => void }, item: { getURL: () => string }) => void;

const downloads = new Map<string, Download>();

vi.mock('electron', () => ({ session: { defaultSession: { on: (name: string, listener: Download) => downloads.set(name, listener) } } }));

const url = 'http://radio.example/listen.pls';
const playlist = '[playlist]\nFile1=http://radio.example/stream\nTitle1=Radio\nLength1=-1\nNumberOfEntries=1\nVersion=2\n';

describe('registerPlaylistDownload', () => {
  const fetchMock = vi.fn<typeof fetch>();
  const send = vi.fn();
  const context = { windows: { main: { webContents: { send } } } } as unknown as ListenerContext;

  const download = () => {
    const preventDefault = vi.fn();
    downloads.get('will-download')?.({ preventDefault }, { getURL: () => url });
    return preventDefault;
  };

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    registerPlaylistDownload(context);
  });

  afterEach(() => {
    vi.resetAllMocks();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('does not save the file, and sends the tracks of it to the renderer', async () => {
    fetchMock.mockResolvedValue(new Response(playlist));

    const preventDefault = download();

    expect(preventDefault).toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(send).toHaveBeenCalledWith('CLICKED_URL', {
        url,
        playlist: [expect.objectContaining({ file: 'http://radio.example/stream', title: 'Radio' })],
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(url, expect.anything());
  });

  it('logs a playlist that cannot be fetched, and sends nothing', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockResolvedValue(new Response('', { status: 404 }));

    download();

    await vi.waitFor(() => expect(logged).toHaveBeenCalledWith(new Error('radio.example answered 404')));
    expect(send).not.toHaveBeenCalled();
  });
});
