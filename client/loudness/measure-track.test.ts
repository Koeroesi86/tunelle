import { beforeEach, describe, expect, it, vi } from 'vitest';
import { measureTrack } from './measure-track';
import { summarise } from './summarise';
import { measureWav } from './wav-stream';

vi.mock('./wav-stream', () => ({ measureWav: vi.fn() }));
vi.mock('./summarise', () => ({ summarise: vi.fn() }));

const summary = { analysis: { integratedLufs: -20 }, trackGain: 2, trackPeak: 0.5 };
const stats = { energies: new Float64Array(1), peak: 0.5, channels: 1, sampleRate: 48000 };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
  vi.mocked(measureWav).mockResolvedValue(stats);
  vi.mocked(summarise).mockReturnValue(summary as never);
});

describe('measureTrack', () => {
  it('asks for the track as a measurement', async () => {
    await measureTrack(1, 'C:/a b.flac', vi.fn());

    expect(fetch).toHaveBeenCalledWith('tunelle://app/track?path=C%3A%2Fa%20b.flac&measure');
  });

  it('measures the answer and reports the summary', async () => {
    expect(await measureTrack(1, 'a.flac', vi.fn())).toEqual({ id: 1, outcome: 'measured', ...summary });
    expect(summarise).toHaveBeenCalledWith([stats]);
  });

  it('passes the progress on to the reading', async () => {
    const progress = vi.fn();
    await measureTrack(1, 'a.flac', progress);

    expect(measureWav).toHaveBeenCalledWith({ ok: true }, progress);
  });

  it('reports a track with no block above the gate as silent', async () => {
    vi.mocked(summarise).mockReturnValue(undefined);

    expect(await measureTrack(1, 'a.flac', vi.fn())).toEqual({ id: 1, outcome: 'silent' });
  });

  it.each(['unreadable', 'undecodable'] as const)('reports what the reading says: %s', async (outcome) => {
    vi.mocked(measureWav).mockResolvedValue(outcome);

    expect(await measureTrack(1, 'a.flac', vi.fn())).toEqual({ id: 1, outcome });
  });

  it.each([[() => Promise.resolve({ ok: false })], [() => Promise.reject(new Error('down'))]])(
    'reports an answer that is not ok or fails as unreadable',
    async (fetcher) => {
      vi.stubGlobal('fetch', vi.fn(fetcher));

      expect(await measureTrack(1, 'a.flac', vi.fn())).toEqual({ id: 1, outcome: 'unreadable' });
      expect(measureWav).not.toHaveBeenCalled();
    }
  );
});
