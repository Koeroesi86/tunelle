/** What a station queued behind a track sounded like, from the samples of the output. See docs/app/native-engine-gapless.md */

export const trackHz = 2000;
/** The station is a tone that steps 50 Hz each second, and is silent for the first 50 ms of every second but the first */
export const stationHz = (second: number) => 300 + 50 * (second % 20);
const markSeconds = 0.05;

const windowSeconds = 0.01;
/** A window whose samples all stay under this is silence */
const silent = 0.01;

type Kind = 'silence' | 'track' | 'station';

/** The pitch of a tone from its rising zero crossings; good to 1 / seconds Hz */
export const frequencyOf = (samples: Float32Array, rate: number) =>
  (samples.filter((sample, index) => sample >= 0 && samples[index - 1] < 0).length * rate) / samples.length;

/** What each 10 ms window holds: nothing, the tone of the track, or any other tone */
export const classify = (samples: Float32Array, rate: number): Kind[] => {
  const size = Math.round(rate * windowSeconds);
  return Array.from({ length: Math.floor(samples.length / size) }, (_, index): Kind => {
    const window = samples.subarray(index * size, (index + 1) * size);
    if (window.every((sample) => Math.abs(sample) < silent)) return 'silence';
    return Math.abs(frequencyOf(window, rate) - trackHz) < 300 ? 'track' : 'station';
  });
};

/** The samples of a station from the second `from` on, as the stream sends it: `seconds` long */
export const stationSamples = (rate: number, from: number, seconds: number) =>
  Float32Array.from({ length: Math.round(rate * seconds) }, (_, index) => {
    const time = from + index / rate;
    const second = Math.floor(time);
    return second > 0 && time - second < markSeconds ? 0 : 0.5 * Math.sin(2 * Math.PI * stationHz(second) * (time - second));
  });

export interface Join {
  /** The silence between the last of the track and the first of the station, in 10 ms windows */
  gap: number;
  /** When the station was heard first, in seconds of the recording */
  stationAt: number;
  /** The second of the station that was heard at its first mark, and when that was: the station is `markAt - connectedAt - second` behind live */
  second: number;
  markAt: number;
}

/** The join of the track and the station, undefined while one of them was not heard or no mark of the station followed */
export const joinOf = (samples: Float32Array, rate: number): Join | undefined => {
  const kinds = classify(samples, rate);
  const trackEnd = kinds.lastIndexOf('track');
  const first = kinds.findIndex((kind, index) => index > trackEnd && kind === 'station');
  const mark = kinds.findIndex((kind, index) => index > first && first > 0 && kind === 'silence' && kinds[index - 1] === 'station');
  const after = kinds.findIndex((kind, index) => index > mark && mark > 0 && kind === 'station');
  if (trackEnd < 0 || first < 0 || mark < 0 || after < 0) return undefined;

  const size = Math.round(rate * windowSeconds);
  const heard = frequencyOf(samples.subarray((after + 1) * size, (after + 11) * size), rate);
  return {
    gap: (first - trackEnd - 1) * windowSeconds,
    stationAt: first * windowSeconds,
    second: Math.round((heard - 300) / 50),
    markAt: mark * windowSeconds,
  };
};
