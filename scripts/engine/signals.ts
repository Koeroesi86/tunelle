/** The test signals of the comparison with Chromium, and how the two results are measured. See docs/app/native-engine-chromium.md */

export const sine = (frequency: number, rate: number, seconds: number, amplitude: number, phase = 0) =>
  Float32Array.from({ length: rate * seconds }, (_, index) => amplitude * Math.sin((2 * Math.PI * frequency * index) / rate + phase));

/** 20 Hz to 20 kHz in equal time per octave */
export const sweep = (rate: number, seconds: number, amplitude: number) => {
  const octaves = Math.log(20000 / 20);
  return Float32Array.from({ length: rate * seconds }, (_, index) => {
    const turns = ((20 * seconds) / octaves) * (Math.exp((index / rate / seconds) * octaves) - 1);
    return amplitude * Math.sin(2 * Math.PI * turns);
  });
};

/** Ten notes with a slow tremolo and noise, the same on every run */
export const music = (rate: number, seconds: number) => {
  const notes = [55, 110, 165, 220, 330, 440, 660, 1320, 3520, 9000];
  let seed = 1;
  return Float32Array.from({ length: rate * seconds }, (_, index) => {
    seed = (seed * 48271) % 2147483647;
    const time = index / rate;
    const tones = notes.reduce((sum, hz) => sum + 0.04 * Math.sin(2 * Math.PI * hz * time), 0);
    return tones * (0.7 + 0.3 * Math.sin(2 * Math.PI * 0.5 * time)) + 0.02 * ((2 * seed) / 2147483647 - 1);
  });
};

export const interleave = (channels: Float32Array[]) =>
  Float32Array.from({ length: channels[0].length * channels.length }, (_, index) => channels[index % channels.length][Math.floor(index / channels.length)]);

export const channelOf = (samples: Float32Array, channel: number, channels: number) => samples.filter((_, index) => index % channels === channel);

/** A 32 bit float WAV of interleaved samples */
export const floatWav = (samples: Float32Array, rate: number, channels: number) => {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples.byteLength, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(3, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * channels * 4, 28);
  header.writeUInt16LE(channels * 4, 32);
  header.writeUInt16LE(32, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples.byteLength, 40);
  return Buffer.concat([header, Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)]);
};

export const decibels = (value: number) => 20 * Math.log10(value);

/** The largest difference in dBFS and the signal to noise ratio in dB against `reference`, over the length of the shorter */
export const difference = (reference: Float32Array, samples: Float32Array) => {
  const length = Math.min(reference.length, samples.length);
  let largest = 0;
  let signal = 0;
  let noise = 0;
  for (let index = 0; index < length; index++) {
    const error = samples[index] - reference[index];
    largest = Math.max(largest, Math.abs(error));
    signal += reference[index] ** 2;
    noise += error ** 2;
  }
  return { largest: decibels(largest), snr: 10 * Math.log10(signal / noise) };
};

const windowLevel = (samples: Float32Array, rate: number, frequency: number) => {
  let re = 0;
  let im = 0;
  samples.forEach((sample, index) => {
    const turn = (2 * Math.PI * frequency * index) / rate;
    re += sample * Math.cos(turn);
    im += sample * Math.sin(turn);
  });
  return (2 * Math.hypot(re, im)) / samples.length;
};

/** The amplitude of a tone, the median of 0.1 s windows, as a capture of Chromium has gaps that would lower one long window */
export const toneLevel = (samples: Float32Array, rate: number, frequency: number) => {
  const size = rate / 10;
  const levels = Array.from({ length: Math.floor(samples.length / size) }, (_, window) =>
    windowLevel(samples.subarray(window * size, (window + 1) * size), rate, frequency)
  ).sort((a, b) => a - b);
  return levels[Math.floor(levels.length / 2)];
};
