import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isHeld } from '../../protocols/held-files';
import { downloadSource, stalled } from '../../protocols/source-download';
import { downloadedFormat } from '../../protocols/source-format';
import { loadSourceTrack } from './load-source-track';
import { loadTrack } from './load-track';

vi.mock('../../protocols/decoded-track');
vi.mock('../../protocols/source-download');
vi.mock('../../protocols/source-format');
vi.mock('./load-track');

const engine = { send: vi.fn(), sendData: vi.fn(), onEvent: vi.fn(), exited: Promise.resolve(0), close: vi.fn() };
const client = { stream: vi.fn(), cover: vi.fn() };
const playerOf = vi.fn();
const path = 'subsonic:96062a9b-0601-11e8-ae97-52543be04c81:42';
const format = { codec: 'FLAC', bitDepth: 16 };

const failed = vi.fn();

describe('loadSourceTrack', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    playerOf.mockResolvedValue(client);
    vi.mocked(downloadedFormat).mockResolvedValue(format);
    vi.mocked(loadTrack).mockResolvedValue(true);
  });

  it('downloads the track, holds the file until the load ends, and loads it as a file', async () => {
    vi.mocked(downloadSource).mockResolvedValue('/cache/track.src');
    const load = new AbortController();

    await expect(loadSourceTrack(engine, path, load.signal, { playerOf }, failed)).resolves.toBe(true);
    expect(loadTrack).toHaveBeenCalledWith(engine, { path: '/cache/track.src', ...format }, load.signal, failed, undefined);
    expect(isHeld('/cache/track.src')).toBe(true);
    load.abort();
    expect(isHeld('/cache/track.src')).toBe(false);
  });

  it('loads nothing when the download fails or its server goes silent', async () => {
    const { signal } = new AbortController();
    vi.mocked(downloadSource).mockRejectedValueOnce(new Error('gone')).mockResolvedValueOnce(stalled).mockResolvedValueOnce(undefined);

    await expect(loadSourceTrack(engine, path, signal, { playerOf }, failed)).resolves.toBe(false);
    await expect(loadSourceTrack(engine, path, signal, { playerOf }, failed)).resolves.toBe(false);
    await expect(loadSourceTrack(engine, path, signal, { playerOf }, failed)).resolves.toBe(false);
    expect(loadTrack).not.toHaveBeenCalled();
  });

  it('loads nothing for a path that is no track of a known server', async () => {
    playerOf.mockResolvedValue(undefined);
    const { signal } = new AbortController();

    await expect(loadSourceTrack(engine, path, signal, { playerOf }, failed)).resolves.toBe(false);
    await expect(loadSourceTrack(engine, '/music/song.flac', signal, { playerOf }, failed)).resolves.toBe(false);
    expect(downloadSource).not.toHaveBeenCalled();
  });
});
