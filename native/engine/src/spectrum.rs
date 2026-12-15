//! The bytes that an `AnalyserNode` gives for the bars of the page, from the last samples that were rendered. See docs/app/native-engine-page.md.
use std::f64::consts::PI;

/// The `fftSize` of the analyser of `client/audio/context.ts`, and its `smoothingTimeConstant`
const SIZE: usize = 2048;
const SMOOTHING: f64 = 0.8;
/// The dB that the bytes span, the defaults of an `AnalyserNode`
const MIN_DECIBELS: f64 = -100.0;
const MAX_DECIBELS: f64 = -30.0;

/// The most frames the analysed window can lag behind the last rendered one
const MAX_DELAY: usize = 1 << 16;

pub struct Spectrum {
    /// The last mono samples, as a ring of which `at` is the oldest
    samples: Vec<f32>,
    at: usize,
    smoothed: Vec<f64>,
}

impl Spectrum {
    pub fn new() -> Self {
        Spectrum { samples: vec![0.0; SIZE + MAX_DELAY], at: 0, smoothed: vec![0.0; SIZE / 2] }
    }

    pub fn push(&mut self, sample: f32) {
        self.samples[self.at] = sample;
        self.at = (self.at + 1) % self.samples.len();
    }

    /// One byte per frequency bin, smoothed over the calls, with the formulas of the Web Audio specification, of the window that
    /// ends `delay` frames before the last rendered one: what the device has queued is rendered, and not heard yet
    pub fn bins(&mut self, delay: usize) -> Vec<u8> {
        let length = self.samples.len();
        let start = length + self.at - SIZE - delay.min(MAX_DELAY);
        let mut values: Vec<(f64, f64)> = (0..SIZE)
            .map(|index| {
                let turn = 2.0 * PI * index as f64 / SIZE as f64;
                let window = 0.42 - 0.5 * turn.cos() + 0.08 * (2.0 * turn).cos();
                (f64::from(self.samples[(start + index) % length]) * window, 0.0)
            })
            .collect();
        fft(&mut values);
        self.smoothed
            .iter_mut()
            .zip(values)
            .map(|(smoothed, (re, im))| {
                *smoothed = SMOOTHING * *smoothed + (1.0 - SMOOTHING) * re.hypot(im) / SIZE as f64;
                let decibels = 20.0 * smoothed.log10();
                // `as` cuts to the range of a byte, silence included
                (255.0 / (MAX_DECIBELS - MIN_DECIBELS) * (decibels - MIN_DECIBELS)) as u8
            })
            .collect()
    }
}

/// Radix 2 in place, of a length that is a power of two
fn fft(values: &mut [(f64, f64)]) {
    let length = values.len();
    let bits = length.trailing_zeros();
    for index in 0..length {
        let reversed = index.reverse_bits() >> (usize::BITS - bits);
        if index < reversed {
            values.swap(index, reversed);
        }
    }
    let mut half = 1;
    while half < length {
        for index in (0..length).filter(|index| index & half == 0) {
            let (sin, cos) = (-PI * (index % half) as f64 / half as f64).sin_cos();
            let (a, b) = (values[index], values[index + half]);
            let turned = (b.0 * cos - b.1 * sin, b.0 * sin + b.1 * cos);
            values[index] = (a.0 + turned.0, a.1 + turned.1);
            values[index + half] = (a.0 - turned.0, a.1 - turned.1);
        }
        half *= 2;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gives_nothing_for_silence() {
        assert!(Spectrum::new().bins(0).iter().all(|byte| *byte == 0));
    }

    #[test]
    fn peaks_at_the_bin_of_a_tone_and_rises_over_the_calls() {
        let mut spectrum = Spectrum::new();
        (0..SIZE).for_each(|index| spectrum.push((0.01 * (2.0 * PI * 64.0 * index as f64 / SIZE as f64).sin()) as f32));

        let first = spectrum.bins(0);
        let second = spectrum.bins(0);

        // 0.01 is -40 dB, the window leaves 0.21 of it at the bin of the tone, and the first call keeps a fifth: -67.5 dB
        assert_eq!(first[64], 118);
        assert!(second[64] > first[64]);
        assert_eq!(first.iter().max(), Some(&first[64]));
        assert_eq!(first[200], 0);
    }

    /// A burst that is `delay` frames old shows in the bars only when the window is moved back by that much
    #[test]
    fn follows_what_is_heard_when_samples_are_queued() {
        let burst = |spectrum: &mut Spectrum| (0..SIZE).for_each(|index| spectrum.push((0.01 * (2.0 * PI * 64.0 * index as f64 / SIZE as f64).sin()) as f32));
        let loudest = |delay: usize, queued: usize| {
            let mut spectrum = Spectrum::new();
            burst(&mut spectrum);
            (0..queued).for_each(|_| spectrum.push(0.0));
            spectrum.bins(delay).into_iter().max()
        };
        assert_eq!(loudest(0, 4000), Some(0));
        assert_eq!(loudest(4000, 4000), Some(118));
        assert_eq!(loudest(MAX_DELAY * 2, 4000), Some(0));
    }

    /// What an `AnalyserNode` of Chromium gave at the 60th read of seven tones of 0.08 at 48 kHz (200, 500, 1000, 2500, 5000, 9000 and 15 kHz), at the bins of the tones and at 40
    const CHROMIUM: [(usize, u8); 8] = [(9, 231), (21, 233), (43, 233), (107, 233), (213, 233), (384, 234), (640, 234), (40, 68)];

    #[test]
    fn gives_the_bytes_of_chromium_within_a_few_steps() {
        let tones = [200.0, 500.0, 1000.0, 2500.0, 5000.0, 9000.0, 15000.0];
        let mut spectrum = Spectrum::new();
        let sound = |index: usize| tones.iter().enumerate().map(|(at, hz)| 0.08 * (2.0 * PI * hz * index as f64 / 48000.0 + at as f64).sin()).sum::<f64>();
        (0..96000).for_each(|index| spectrum.push(sound(index) as f32));
        let bins = (0..60).map(|_| spectrum.bins(0)).last().unwrap();
        for (bin, expected) in CHROMIUM {
            assert!(bins[bin].abs_diff(expected) <= 4, "bin {bin}: {} is not {expected}", bins[bin]);
        }
    }
}
