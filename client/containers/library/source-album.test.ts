import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AlbumSummary, Track } from '@shared/types/library';
import { fetchAlbum } from '../../services/library-api';
import { sourceAlbumActions } from './source-album';

vi.mock('../../services/library-api', () => ({ fetchAlbum: vi.fn() }));

const summary: AlbumSummary = { id: 'al1', title: 'Album', path: 'plex:server:al1', artist: 'Bach', cover: null, duration: null, year: '', trackCount: 1 };
const { trackCount: _trackCount, ...rest } = summary;
const unloaded = { ...rest, tracks: [] };
const tracks = [{ path: 'plex:server:1' } as Track];
const opened = { ...rest, tracks };

describe('the actions of an album of a server', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('opens the page of the album at once, and fills it with the answer of the server', async () => {
    vi.mocked(fetchAlbum).mockResolvedValue(opened);
    const dispatch = vi.fn();

    const loading = sourceAlbumActions(dispatch).openAlbum(summary);
    expect(dispatch.mock.calls).toEqual([[{ type: 'SELECT_ALBUM', payload: { album: unloaded, loading: true } }]]);

    await loading;
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'SOURCE_ALBUM_ANSWERED', payload: { album: opened } });
  });

  it('says on the page that the server did not answer', async () => {
    vi.mocked(fetchAlbum).mockRejectedValue(new Error('gone'));
    const dispatch = vi.fn();

    await sourceAlbumActions(dispatch).openAlbum(summary);

    expect(dispatch).toHaveBeenLastCalledWith({ type: 'SOURCE_ALBUM_ANSWERED', payload: { album: unloaded, failed: true } });
  });

  it('plays the tracks without opening the page', async () => {
    vi.mocked(fetchAlbum).mockResolvedValue(opened);
    const dispatch = vi.fn();

    await sourceAlbumActions(dispatch).playAlbum(summary);

    expect(dispatch.mock.calls).toEqual([[{ type: 'PLAY_TRACKS', payload: { tracks } }]]);
  });

  it('opens the page of an album without tracks instead of playing it', async () => {
    vi.mocked(fetchAlbum).mockResolvedValue({ ...rest, tracks: [] });
    const dispatch = vi.fn();

    await sourceAlbumActions(dispatch).playAlbum(summary);

    expect(dispatch.mock.calls).toEqual([[{ type: 'SELECT_ALBUM', payload: { album: unloaded } }]]);
  });

  it('opens the page of an album that could not be played, to say so', async () => {
    vi.mocked(fetchAlbum).mockRejectedValue(new Error('gone'));
    const dispatch = vi.fn();

    await sourceAlbumActions(dispatch).playAlbum(summary);

    expect(dispatch.mock.calls).toEqual([[{ type: 'SELECT_ALBUM', payload: { album: unloaded, failed: true } }]]);
  });
});
