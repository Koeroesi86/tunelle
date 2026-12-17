import { describe, expect, it } from 'vitest';
import { frequencyOf, joinOf, stationSamples, trackHz } from './station-join-analysis';
import { sine } from './signals';

const rate = 44100;
const silence = (seconds: number) => new Float32Array(Math.round(rate * seconds));
const joined = (...parts: Float32Array[]) => Float32Array.from(parts.flatMap((part) => Array.from(part)));

describe('station join analysis', () => {
  it('reads the pitch of a tone', () => {
    expect(frequencyOf(sine(440, rate, 1, 0.5), rate)).toBeCloseTo(440, -1);
  });

  it('finds the gap between the track and the station, and the second of the station heard at its first mark', () => {
    // the station is heard from its 3rd second, so its mark of the 4th second comes 0.4 s after
    const samples = joined(silence(0.5), sine(trackHz, rate, 2, 0.5), silence(0.2), stationSamples(rate, 2.6, 3));

    const join = joinOf(samples, rate);

    expect(join?.gap).toBeCloseTo(0.2, 1);
    expect(join?.second).toBe(3);
    expect(join?.markAt).toBeCloseTo(0.5 + 2 + 0.2 + 0.4, 1);
  });

  it('says there is no gap when the station follows the track at once', () => {
    const join = joinOf(joined(sine(trackHz, rate, 2, 0.5), stationSamples(rate, 0.5, 3)), rate);

    expect(join?.gap).toBeLessThan(0.02);
  });

  it('gives nothing while the station was not heard', () => {
    expect(joinOf(joined(sine(trackHz, rate, 2, 0.5), silence(1)), rate)).toBeUndefined();
  });
});
