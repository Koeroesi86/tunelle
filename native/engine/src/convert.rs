//! Brings the frames of a file to the channels and the rate of the output. A format that the output takes goes through as it is.
//! See docs/app/native-engine.md.
use std::f64::consts::{FRAC_1_SQRT_2, PI};

/// Half of the kernel in zero crossings, the share of the Nyquist frequency that is kept, and the window (about 80 dB)
const HALF: f64 = 64.0;
const CUTOFF: f64 = 0.95;
const BETA: f64 = 8.0;

/// One frame as the speaker layouts of Web Audio make two channels of it, and 3, 5, 7 and 8 channels as a player does
/// (front, centre, low frequency, back or surround and side, as ffmpeg orders them); another layout keeps its first two
fn mix(frame: &[f32], channels: usize, out: &mut Vec<f32>) {
    let side = FRAC_1_SQRT_2 as f32;
    match (frame, channels) {
        (&[mono], 2) => out.extend([mono, mono]),
        (&[left, right, back_left, back_right], 2) => out.extend([0.5 * (left + back_left), 0.5 * (right + back_right)]),
        // the low frequency channel is dropped
        (&[left, right, center, _, back_left, back_right], 2) => out.extend([left + side * (center + back_left), right + side * (center + back_right)]),
        (&[left, right, center], 2) => out.extend([left + side * center, right + side * center]),
        (&[left, right, center, back_left, back_right], 2) => out.extend([left + side * (center + back_left), right + side * (center + back_right)]),
        (&[left, right, center, _, back, side_left, side_right], 2) => out.extend([left + side * (center + side_left) + 0.5 * back, right + side * (center + side_right) + 0.5 * back]),
        (&[left, right, center, _, back_left, back_right, side_left, side_right], 2) => {
            out.extend([left + side * center + 0.5 * (side_left + back_left), right + side * center + 0.5 * (side_right + back_right)])
        }
        _ => out.extend(&frame[..channels]),
    }
}

/// The modified Bessel function of the first kind, order 0, of the Kaiser window
fn bessel(x: f64) -> f64 {
    let (mut sum, mut term) = (1.0, 1.0);
    for k in 1..32 {
        term *= (x / (2.0 * f64::from(k))).powi(2);
        sum += term;
    }
    sum
}

fn divisor(a: u32, b: u32) -> u32 {
    if b == 0 {
        a
    } else {
        divisor(b, a % b)
    }
}

/// A windowed sinc with one set of weights for each place an output frame can have between two input frames
struct Resampler {
    /// Output frames for every `down` input frames
    up: usize,
    down: usize,
    half: usize,
    weights: Vec<f32>,
    /// Frames that are not used up yet; `index` and `phase` are the place of the next output frame among them
    held: Vec<f32>,
    index: usize,
    phase: usize,
}

impl Resampler {
    fn new(from: u32, to: u32, channels: usize) -> Self {
        let common = divisor(from, to);
        let (up, down) = ((to / common) as usize, (from / common) as usize);
        let cutoff = CUTOFF * (f64::from(to) / f64::from(from)).min(1.0);
        let half = (HALF / cutoff).ceil() as usize;
        let mut weights = Vec::with_capacity(up * half * 2);
        for phase in 0..up {
            let row: Vec<f64> = (0..half * 2)
                .map(|tap| {
                    let x = tap as f64 - (half - 1) as f64 - phase as f64 / up as f64;
                    let angle = PI * cutoff * x;
                    let sinc = if angle == 0.0 { 1.0 } else { angle.sin() / angle };
                    sinc * bessel(BETA * (1.0 - (x / half as f64).powi(2)).max(0.0).sqrt())
                })
                .collect();
            let sum: f64 = row.iter().sum();
            weights.extend(row.iter().map(|weight| (weight / sum) as f32));
        }
        let mut resampler = Resampler { up, down, half, weights, held: Vec::new(), index: 0, phase: 0 };
        resampler.reset(channels);
        resampler
    }

    /// Silence before the first frame, so the first output frame is at its place
    fn reset(&mut self, channels: usize) {
        self.held = vec![0.0; (self.half - 1) * channels];
        self.index = self.half - 1;
        self.phase = 0;
    }

    /// The output frames whose place is before `end` and whose weights have all their input
    fn run(&mut self, channels: usize, end: usize, out: &mut Vec<f32>) {
        let taps = self.half * 2;
        while self.index < end && self.index + self.half < self.held.len() / channels {
            let first = (self.index + 1 - self.half) * channels;
            let weights = &self.weights[self.phase * taps..][..taps];
            let window = &self.held[first..first + taps * channels];
            out.extend((0..channels).map(|channel| window.iter().skip(channel).step_by(channels).zip(weights).map(|(sample, weight)| sample * weight).sum::<f32>()));
            self.phase += self.down;
            self.index += self.phase / self.up;
            self.phase %= self.up;
        }
        let used = (self.index + 1).saturating_sub(self.half).min(self.held.len() / channels);
        self.held.drain(..used * channels);
        self.index -= used;
    }
}

pub struct Converter {
    from_channels: usize,
    channels: usize,
    resampler: Option<Resampler>,
}

impl Converter {
    pub fn new((from_rate, from_channels): (u32, u16), (rate, channels): (u32, u16)) -> Self {
        let resampler = (from_rate != rate).then(|| Resampler::new(from_rate, rate, usize::from(channels)));
        Converter { from_channels: usize::from(from_channels), channels: usize::from(channels), resampler }
    }

    /// The interleaved frames of the output for these of the file; a resampler holds some back for the next call
    pub fn process(&mut self, samples: Vec<f32>) -> Vec<f32> {
        let mixed = if self.from_channels == self.channels {
            samples
        } else {
            let mut mixed = Vec::with_capacity(samples.len() / self.from_channels * self.channels);
            samples.chunks_exact(self.from_channels).for_each(|frame| mix(frame, self.channels, &mut mixed));
            mixed
        };
        let Some(resampler) = self.resampler.as_mut() else { return mixed };
        resampler.held.extend(mixed);
        let mut out = Vec::new();
        resampler.run(self.channels, usize::MAX, &mut out);
        out
    }

    /// The frames that were held back, as no more input comes
    pub fn flush(&mut self) -> Vec<f32> {
        let mut out = Vec::new();
        let Some(resampler) = self.resampler.as_mut() else { return out };
        let end = resampler.held.len() / self.channels;
        resampler.held.resize((end + resampler.half) * self.channels, 0.0);
        resampler.run(self.channels, end, &mut out);
        resampler.reset(self.channels);
        out
    }

    /// Forgets what is held, for a seek
    pub fn reset(&mut self) {
        if let Some(resampler) = self.resampler.as_mut() {
            resampler.reset(self.channels);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(frequency: f64, rate: u32, frames: usize) -> Vec<f32> {
        (0..frames).map(|frame| (2.0 * PI * frequency * frame as f64 / f64::from(rate)).sin() as f32 * 0.5).collect()
    }

    /// A tone in chunks of an odd size through the converter, to the end
    fn resampled(frequency: f64, from: u32, to: u32) -> Vec<f32> {
        let mut converter = Converter::new((from, 1), (to, 1));
        let mut out: Vec<f32> = tone(frequency, from, from as usize / 10).chunks(37).flat_map(|chunk| converter.process(chunk.to_vec())).collect();
        out.extend(converter.flush());
        out
    }

    /// The largest difference, without the two ends where the tone starts and stops
    fn difference(samples: &[f32], expected: &[f32]) -> f32 {
        samples.iter().zip(expected).skip(300).take(samples.len() - 600).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max)
    }

    #[test]
    fn keeps_a_tone_and_its_length_at_another_rate() {
        for (from, to) in [(44100, 48000), (48000, 44100), (96000, 48000), (22050, 48000)] {
            let out = resampled(1000.0, from, to);
            assert_eq!(out.len(), to as usize / 10, "{from} to {to}");
            assert!(difference(&out, &tone(1000.0, to, out.len())) < 0.001, "{from} to {to}");
        }
    }

    /// The level of a tone at `frequency` in the middle of `samples`, in dB of the 0.5 that `tone` has
    fn level(samples: &[f32], rate: u32, frequency: f64) -> f64 {
        let (from, to) = (samples.len() / 4, samples.len() * 3 / 4);
        let (re, im) = (from..to).fold((0.0, 0.0), |(re, im), index| {
            let turn = 2.0 * PI * frequency * index as f64 / f64::from(rate);
            (re + f64::from(samples[index]) * turn.cos(), im + f64::from(samples[index]) * turn.sin())
        });
        20.0 * (2.0 * re.hypot(im) / (to - from) as f64 / 0.5).log10()
    }

    /// Measured against the media element of Chromium, see docs/app/native-engine-chromium.md: flat up to 20 kHz, down at the cut
    #[test]
    fn is_flat_in_the_band_and_holds_back_what_is_over_it() {
        let band = resampled(20000.0, 96000, 44100);
        assert!(level(&band, 44100, 20000.0).abs() < 0.1);
        let over = resampled(22000.0, 96000, 44100);
        assert!(level(&over, 44100, 22000.0) < -80.0);
        let alias = resampled(23000.0, 96000, 44100);
        assert!(level(&alias, 44100, 44100.0 - 23000.0) < -85.0);
    }

    #[test]
    fn removes_what_the_lower_rate_can_not_hold() {
        let out = resampled(30000.0, 96000, 48000);
        assert!(difference(&out, &vec![0.0; out.len()]) < 0.001);
    }

    #[test]
    fn leaves_every_bit_of_a_format_the_output_takes() {
        let mut converter = Converter::new((44100, 2), (44100, 2));
        assert_eq!(converter.process(vec![0.1, -0.2]), vec![0.1, -0.2]);
        assert!(converter.flush().is_empty());
    }

    #[test]
    fn starts_again_after_a_reset() {
        let mut converter = Converter::new((44100, 1), (48000, 1));
        let first = converter.process(tone(500.0, 44100, 500));
        converter.reset();
        assert_eq!(converter.process(tone(500.0, 44100, 500)), first);
    }

    #[test]
    fn mixes_to_two_channels_as_web_audio_does() {
        let two = |frame: &[f32]| Converter::new((48000, frame.len() as u16), (48000, 2)).process(frame.to_vec());
        let side = FRAC_1_SQRT_2 as f32;
        assert_eq!(two(&[0.5]), vec![0.5, 0.5]);
        assert_eq!(two(&[0.5, 0.25, 0.25, 0.75]), vec![0.375, 0.5]);
        assert_eq!(two(&[0.5, 0.25, 0.5, 1.0, 0.25, 0.0]), vec![0.5 + side * 0.75, 0.25 + side * 0.5]);
        assert_eq!(two(&[0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]), vec![0.1, 0.2]);
    }

    #[test]
    fn puts_a_tone_of_one_channel_where_the_layout_says() {
        let side = FRAC_1_SQRT_2 as f32;
        let tone = |channels: usize, channel: usize| {
            let mut frame = vec![0.0; channels];
            frame[channel] = 1.0;
            Converter::new((48000, channels as u16), (48000, 2)).process(frame)
        };
        assert_eq!(tone(3, 2), vec![side, side]);
        assert_eq!(tone(5, 3), vec![side, 0.0]);
        assert_eq!(tone(5, 4), vec![0.0, side]);
        assert_eq!(tone(7, 2), vec![side, side]);
        assert_eq!(tone(7, 3), vec![0.0, 0.0]);
        assert_eq!(tone(7, 4), vec![0.5, 0.5]);
        assert_eq!(tone(7, 5), vec![side, 0.0]);
        assert_eq!(tone(8, 2), vec![side, side]);
        assert_eq!(tone(8, 3), vec![0.0, 0.0]);
        assert_eq!(tone(8, 4), vec![0.5, 0.0]);
        assert_eq!(tone(8, 7), vec![0.0, 0.5]);
        assert_eq!(tone(8, 0), vec![1.0, 0.0]);
    }
}
