import { beforeEach, describe, expect, it, vi } from 'vitest';
import { playableFile } from '../../protocols/decoded-track';
import { isHeld } from '../../protocols/held-files';
import { windowedTrack } from '../../protocols/windowed-track';
import { loadTrack } from './load-track';
import { serveBytes } from './serve-bytes';

vi.mock('../../protocols/decoded-track');
vi.mock('../../protocols/windowed-track');
vi.mock('./serve-bytes');

const engine = { send: vi.fn(), sendData: vi.fn(), onEvent: vi.fn(), exited: Promise.resolve(0), close: vi.fn() };
const track = { path: '/music/song.flac', codec: 'FLAC', bitDepth: 16, sampleRate: 44100 };

const failed = vi.fn();

describe('loadTrack', () => {
  beforeEach(() => vi.resetAllMocks());

  it('feeds the engine from the windows of the decode', async () => {
    const windowed = { size: 100, read: vi.fn() };
    vi.mocked(windowedTrack).mockResolvedValue(windowed);
    const { signal } = new AbortController();

    await expect(loadTrack(engine, track, signal, failed)).resolves.toBe(true);
    expect(serveBytes).toHaveBeenCalledWith(engine, track.path, { ...windowed, depth: 16 }, signal, undefined, failed);
    expect(playableFile).not.toHaveBeenCalled();
  });

  it('loads the whole decode otherwise, and holds it until the load ends', async () => {
    vi.mocked(playableFile).mockResolvedValue('/cache/copy.wav');
    const load = new AbortController();

    await expect(loadTrack(engine, track, load.signal, failed)).resolves.toBe(true);
    expect(engine.send).toHaveBeenCalledWith({ cmd: 'load', path: '/cache/copy.wav', depth: 16 });
    expect(isHeld('/cache/copy.wav')).toBe(true);
    load.abort();
    expect(isHeld('/cache/copy.wav')).toBe(false);
  });

  it('says no depth for a track of an unknown one', async () => {
    vi.mocked(playableFile).mockResolvedValue('/cache/copy.wav');

    await loadTrack(engine, { ...track, bitDepth: null }, new AbortController().signal, failed);

    expect(engine.send).toHaveBeenCalledWith({ cmd: 'load', path: '/cache/copy.wav', depth: undefined });
  });

  it('loads nothing when no decoder plays the track or the load is over', async () => {
    await expect(loadTrack(engine, track, new AbortController().signal, failed)).resolves.toBe(false);
    vi.mocked(playableFile).mockResolvedValue('/cache/copy.wav');
    await expect(loadTrack(engine, track, AbortSignal.abort(), failed)).resolves.toBe(false);
    expect(engine.send).not.toHaveBeenCalled();
    expect(serveBytes).not.toHaveBeenCalled();
  });
});
