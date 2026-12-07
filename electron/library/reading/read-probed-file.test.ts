import { beforeEach, describe, expect, it, vi } from 'vitest';
import { probeTrack } from '../../protocols/probe-audio';
import { readProbedFile } from './read-probed-file';

vi.mock('../../protocols/probe-audio', () => ({ probeTrack: vi.fn() }));

const probed = { codec: 'TTA', sampleRate: 44100, bitrate: undefined, bitsPerSample: 16, duration: 1, tags: {} };

describe('readProbedFile', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('gives the format, and marks TTA and TAK lossless and DTS lossy', async () => {
    vi.mocked(probeTrack)
      .mockResolvedValueOnce(probed)
      .mockResolvedValueOnce({ ...probed, codec: 'TAK' })
      .mockResolvedValueOnce({ ...probed, codec: 'MUSEPACK', bitsPerSample: undefined })
      .mockResolvedValueOnce({ ...probed, codec: 'DTS', bitsPerSample: undefined });

    await expect(readProbedFile('/a.tta')).resolves.toMatchObject({
      format: { codec: 'TTA', sampleRate: 44100, bitsPerSample: 16, duration: 1, lossless: true },
    });
    await expect(readProbedFile('/a.tak')).resolves.toMatchObject({ format: { codec: 'TAK', lossless: true } });
    await expect(readProbedFile('/a.mpc')).resolves.toMatchObject({ format: { codec: 'MUSEPACK', lossless: false } });
    await expect(readProbedFile('/a.dts')).resolves.toMatchObject({ format: { codec: 'DTS', lossless: false } });
  });

  it('turns the tags into those of the library', async () => {
    vi.mocked(probeTrack).mockResolvedValue({
      ...probed,
      tags: { title: 'Tone', artist: 'Gen', album_artist: 'Band', album: 'Alb', date: '2020-05-01', track: '3/12', disc: '1', genre: 'Test' },
    });

    await expect(readProbedFile('/a.tta')).resolves.toMatchObject({
      common: {
        title: 'Tone',
        artist: 'Gen',
        albumartist: 'Band',
        album: 'Alb',
        year: 2020,
        track: { no: 3, of: 12 },
        disk: { no: 1, of: null },
        genre: ['Test'],
      },
    });
  });

  it('leaves out a year and a track that are no numbers', async () => {
    vi.mocked(probeTrack).mockResolvedValue({ ...probed, tags: { date: 'unknown', track: 'x' } });

    await expect(readProbedFile('/a.tta')).resolves.toMatchObject({ common: { year: undefined, track: { no: null, of: null } } });
  });

  it('reads AMR and AAC of a `.3gp`, and fails on a codec that is not decoded, so the file is not stored', async () => {
    vi.mocked(probeTrack)
      .mockResolvedValueOnce({ ...probed, codec: 'AMR-NB' })
      .mockResolvedValueOnce({ ...probed, codec: 'AAC' })
      .mockResolvedValueOnce({ ...probed, codec: 'QCELP' });

    await expect(readProbedFile('/a.3gp')).resolves.toMatchObject({ format: { codec: 'AMR-NB', lossless: false } });
    await expect(readProbedFile('/a.3gp')).resolves.toMatchObject({ format: { codec: 'AAC', lossless: false } });
    await expect(readProbedFile('/a.3gp')).rejects.toThrow('QCELP of /a.3gp is not decoded');
  });

  it('fails when no ffprobe reads the file', async () => {
    vi.mocked(probeTrack).mockResolvedValue(undefined);

    await expect(readProbedFile('/a.tta')).rejects.toThrow('ffprobe can not read');
  });
});
