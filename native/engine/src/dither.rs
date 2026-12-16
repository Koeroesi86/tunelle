//! TPDF dither for the samples that a held device cuts to fewer bits. See docs/app/native-engine-device.md.

/// The noise generator, a xorshift that never reaches 0
pub struct Dither {
    state: u64,
}

impl Default for Dither {
    fn default() -> Self {
        Dither { state: 0x9E37_79B9_7F4A_7C15 }
    }
}

impl Dither {
    /// Evenly from 0 to 1
    fn random(&mut self) -> f64 {
        self.state ^= self.state << 13;
        self.state ^= self.state >> 7;
        self.state ^= self.state << 17;
        (self.state >> 11) as f64 / (1u64 << 53) as f64
    }

    /// Rounds to `bits` bits with a triangular noise of one step to each side. Samples that all fit those bits stay as they are
    pub fn apply(&mut self, samples: &mut [f64], bits: u32) {
        let scale = f64::from(1u32 << (bits - 1));
        if samples.iter().all(|sample| (sample * scale).fract() == 0.0) {
            return;
        }
        for sample in samples {
            let noise = self.random() - self.random();
            *sample = (*sample * scale + noise).round().clamp(-scale, scale - 1.0) / scale;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const STEP: f64 = 1.0 / 32768.0;

    #[test]
    fn leaves_samples_that_fit_the_depth() {
        let samples = [0.0, STEP, -1.0, 32767.0 * STEP];
        let mut dithered = samples;
        Dither::default().apply(&mut dithered, 16);
        assert_eq!(dithered, samples);
    }

    #[test]
    fn keeps_a_tone_below_one_step_with_an_error_that_does_not_follow_it() {
        let tone: Vec<f64> = (0..100_000).map(|index| 0.4 * STEP * (f64::from(index) * 0.01).sin()).collect();
        let mut dithered = tone.clone();
        Dither::default().apply(&mut dithered, 16);
        assert!(dithered.iter().all(|sample| (sample / STEP).fract() == 0.0));
        let error: Vec<f64> = dithered.iter().zip(&tone).map(|(out, sample)| (out - sample) / STEP).collect();
        // rounding alone gives silence here, whose error is the tone itself turned over
        let mean = |values: Vec<f64>| values.iter().sum::<f64>() / tone.len() as f64;
        let follows = mean(error.iter().zip(&tone).map(|(error, sample)| error * sample / STEP).collect());
        assert!(follows.abs() < 0.005, "{follows}");
        // the noise is the same whether the tone is loud or crosses zero
        let power = |loud: bool| {
            let picked: Vec<f64> = error.iter().zip(&tone).filter(|(_, sample)| (sample.abs() > 0.3 * STEP) == loud).map(|(error, _)| error * error).collect();
            picked.iter().sum::<f64>() / picked.len() as f64
        };
        assert!((power(true) - power(false)).abs() < 0.01, "{} {}", power(true), power(false));
    }

    #[test]
    fn stays_within_full_scale() {
        let mut samples = vec![1.0, -1.0, 0.5 * STEP];
        Dither::default().apply(&mut samples, 16);
        assert!(samples.iter().all(|sample| (-1.0..=32767.0 * STEP).contains(sample)));
    }
}
