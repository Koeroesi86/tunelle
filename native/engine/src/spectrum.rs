//! The bytes that an `AnalyserNode` gives for the bars of the page, from the last samples that were rendered. See docs/app/native-engine-page.md.
use std::f64::consts::PI;

/// The `fftSize` of the analyser of `client/audio/context.ts`, and its `smoothingTimeConstant`
const SIZE: usize = 2048;
const SMOOTHING: f64 = 0.8;
/// The dB that the bytes span, the defaults of an `AnalyserNode`
const MIN_DECIBELS: f64 = -100.0;
const MAX_DECIBELS: f64 = -30.0;

pub struct Spectrum {
    /// The last mono samples, as a ring of which `at` is the oldest
    samples: Vec<f32>,
    at: usize,
    smoothed: Vec<f64>,
}

impl Spectrum {
    pub fn new() -> Self {
        Spectrum { samples: vec![0.0; SIZE], at: 0, smoothed: vec![0.0; SIZE / 2] }
    }

    pub fn push(&mut self, sample: f32) {
        self.samples[self.at] = sample;
        self.at = (self.at + 1) % SIZE;
    }

    /// One byte per frequency bin, smoothed over the calls, with the formulas of the Web Audio specification
    pub fn bins(&mut self) -> Vec<u8> {
        let mut values: Vec<(f64, f64)> = (0..SIZE)
            .map(|index| {
                let turn = 2.0 * PI * index as f64 / SIZE as f64;
                let window = 0.42 - 0.5 * turn.cos() + 0.08 * (2.0 * turn).cos();
                (f64::from(self.samples[(self.at + index) % SIZE]) * window, 0.0)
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
        assert!(Spectrum::new().bins().iter().all(|byte| *byte == 0));
    }

    #[test]
    fn peaks_at_the_bin_of_a_tone_and_rises_over_the_calls() {
        let mut spectrum = Spectrum::new();
        (0..SIZE).for_each(|index| spectrum.push((0.01 * (2.0 * PI * 64.0 * index as f64 / SIZE as f64).sin()) as f32));

        let first = spectrum.bins();
        let second = spectrum.bins();

        // 0.01 is -40 dB, the window leaves 0.21 of it at the bin of the tone, and the first call keeps a fifth: -67.5 dB
        assert_eq!(first[64], 118);
        assert!(second[64] > first[64]);
        assert_eq!(first.iter().max(), Some(&first[64]));
        assert_eq!(first[200], 0);
    }
}
