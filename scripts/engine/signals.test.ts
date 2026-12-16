import { describe, expect, it } from 'vitest';
import { difference, floatWav, interleave, sine, toneLevel } from './signals';

describe('the signals of the comparison with Chromium', () => {
  it('measures a tone at its amplitude, also when one window has a gap', () => {
    const tone = sine(1000, 48000, 1, 0.5);
    tone.fill(0, 4800, 7000);
    expect(toneLevel(tone, 48000, 1000)).toBeCloseTo(0.5, 4);
  });

  it('gives the largest difference in dBFS and the signal to noise ratio', () => {
    const reference = sine(1000, 48000, 1, 0.5);
    const result = difference(
      reference,
      reference.map((sample) => sample * 1.001)
    );
    expect(result.largest).toBeCloseTo(-66, 0);
    expect(result.snr).toBeCloseTo(60, 0);
  });

  it('writes interleaved float samples after a 44 byte header', () => {
    const wav = floatWav(interleave([Float32Array.of(0.5, 0.25), Float32Array.of(-0.5, -0.25)]), 48000, 2);
    expect(wav.length).toBe(60);
    expect([wav.readFloatLE(44), wav.readFloatLE(48)]).toEqual([0.5, -0.5]);
  });
});
