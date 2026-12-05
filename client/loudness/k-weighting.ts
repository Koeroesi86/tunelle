/** The two filters of ITU-R BS.1770 K-weighting: a high shelf, then a high pass. Their coefficients follow from the sample rate, so a file is measured at its own rate with no resampling */
interface Biquad {
  b: [number, number, number];
  a: [number, number];
}

const shelf = { frequency: 1681.974450955533, gain: 3.999843853973347, q: 0.7071752369554196 };
const highPass = { frequency: 38.13547087602444, q: 0.5003270373238773 };

const shelfFilter = (rate: number): Biquad => {
  const k = Math.tan((Math.PI * shelf.frequency) / rate);
  const vh = 10 ** (shelf.gain / 20);
  const vb = vh ** 0.4996667741545416;
  const a0 = 1 + k / shelf.q + k * k;
  return {
    b: [(vh + (vb * k) / shelf.q + k * k) / a0, (2 * (k * k - vh)) / a0, (vh - (vb * k) / shelf.q + k * k) / a0],
    a: [(2 * (k * k - 1)) / a0, (1 - k / shelf.q + k * k) / a0],
  };
};

const highPassFilter = (rate: number): Biquad => {
  const k = Math.tan((Math.PI * highPass.frequency) / rate);
  const a0 = 1 + k / highPass.q + k * k;
  return { b: [1, -2, 1], a: [(2 * (k * k - 1)) / a0, (1 - k / highPass.q + k * k) / a0] };
};

/** One direct form II transposed biquad that starts at rest */
const createBiquad = ({ b, a }: Biquad) => {
  let z1 = 0;
  let z2 = 0;
  return (x: number) => {
    const y = b[0] * x + z1;
    z1 = b[1] * x - a[0] * y + z2;
    z2 = b[2] * x - a[1] * y;
    return y;
  };
};

/** The K-weighting of one channel at `rate`, a sample at a time, so a long file needs no copy of its samples */
export const createKWeighting = (rate: number) => {
  const first = createBiquad(shelfFilter(rate));
  const second = createBiquad(highPassFilter(rate));
  return (x: number) => second(first(x));
};
