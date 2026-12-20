//! What is done to the samples before the output: the normalization gain and the equalizer, as the Web Audio graph does them. See docs/app/native-engine.md.
use crate::spectrum::Spectrum;
use serde::Deserialize;
use std::f64::consts::{PI, SQRT_2};

/// The time constant of the glide to another gain while playing, as `client/audio/context.ts` has it
const RAMP_SECONDS: f64 = 0.05;
/// How long the equalizer that was heard fades into one with another number of bands
const CROSSFADE_SECONDS: f64 = 0.01;

#[derive(Debug, Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum BandType {
    Lowshelf,
    Peaking,
    Highshelf,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq)]
pub struct Band {
    #[serde(rename = "type")]
    pub kind: BandType,
    pub frequency: f64,
    /// In dB
    pub gain: f64,
}

/// `b0, b1, b2, a1, a2`, divided by `a0`
type Coefficients = [f64; 5];

const IDENTITY: Coefficients = [1.0, 0.0, 0.0, 0.0, 0.0];

/// The formulas of the `BiquadFilterNode` (Web Audio specification), with its default Q of 1 and shelf slope of 1
fn coefficients(band: Band, rate: f64) -> Coefficients {
    let a = 10f64.powf(band.gain / 40.0);
    let nyquist_share = (band.frequency / (rate / 2.0)).clamp(0.0, 1.0);
    // at the ends of the range a filter does nothing, or a low shelf raises everything
    if band.gain == 0.0 || nyquist_share <= 0.0 || nyquist_share >= 1.0 {
        let all = band.kind == BandType::Lowshelf && nyquist_share >= 1.0;
        return if all { [a * a, 0.0, 0.0, 0.0, 0.0] } else { IDENTITY };
    }
    let (sin, cos) = (PI * nyquist_share).sin_cos();
    let shelf = sin * SQRT_2 * a.sqrt();
    let [b0, b1, b2, a0, a1, a2] = match band.kind {
        BandType::Peaking => {
            let alpha = sin / 2.0;
            [1.0 + alpha * a, -2.0 * cos, 1.0 - alpha * a, 1.0 + alpha / a, -2.0 * cos, 1.0 - alpha / a]
        }
        BandType::Lowshelf => [
            a * ((a + 1.0) - (a - 1.0) * cos + shelf),
            2.0 * a * ((a - 1.0) - (a + 1.0) * cos),
            a * ((a + 1.0) - (a - 1.0) * cos - shelf),
            (a + 1.0) + (a - 1.0) * cos + shelf,
            -2.0 * ((a - 1.0) + (a + 1.0) * cos),
            (a + 1.0) + (a - 1.0) * cos - shelf,
        ],
        BandType::Highshelf => [
            a * ((a + 1.0) + (a - 1.0) * cos + shelf),
            -2.0 * a * ((a - 1.0) + (a + 1.0) * cos),
            a * ((a + 1.0) + (a - 1.0) * cos - shelf),
            (a + 1.0) - (a - 1.0) * cos + shelf,
            2.0 * ((a - 1.0) - (a + 1.0) * cos),
            (a + 1.0) - (a - 1.0) * cos - shelf,
        ],
    };
    [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0]
}

/// The last two samples in and out of one band of one channel
#[derive(Debug, Clone, Copy, Default)]
struct History {
    x1: f64,
    x2: f64,
    y1: f64,
    y2: f64,
}

impl History {
    fn next(&mut self, coefficients: &Coefficients, x: f64) -> f64 {
        let [b0, b1, b2, a1, a2] = *coefficients;
        let y = b0 * x + b1 * self.x1 + b2 * self.x2 - a1 * self.y1 - a2 * self.y2;
        // huge samples can leave the range of `f32`, which the history would keep for good
        if !(y as f32).is_finite() {
            *self = History::default();
            return 0.0;
        }
        *self = History { x1: x, x2: self.x1, y1: y, y2: self.y1 };
        y
    }
}

/// A sample through the bands of one channel
fn filtered(coefficients: &[Coefficients], history: &mut [History], channels: usize, channel: usize, sample: f32) -> f32 {
    coefficients.iter().enumerate().fold(sample, |sample, (band, coefficients)| history[band * channels + channel].next(coefficients, f64::from(sample)) as f32)
}

/// The equalizer that was heard, while the next one fades in
struct Fading {
    coefficients: Vec<Coefficients>,
    history: Vec<History>,
    /// The share of the next one, up to 1
    level: f64,
}

pub struct Effects {
    bands: Vec<Band>,
    /// The rate that `coefficients` are for; 0 when they are to be made again
    rate: f64,
    channels: usize,
    coefficients: Vec<Coefficients>,
    /// Per band, then per channel
    history: Vec<History>,
    fading: Option<Fading>,
    gain: f64,
    target: f64,
    /// Hears the sound after the gain and before the equalizer, where the analyser of the audio context is
    pub spectrum: Spectrum,
}

impl Effects {
    pub fn new() -> Self {
        Effects { bands: Vec::new(), rate: 0.0, channels: 0, coefficients: Vec::new(), history: Vec::new(), fading: None, gain: 1.0, target: 1.0, spectrum: Spectrum::new() }
    }

    /// Whether the gain or an equalizer changes the sound, which can take it over full scale
    pub fn is_active(&self) -> bool {
        !self.bands.is_empty() || self.fading.is_some() || self.gain != 1.0 || self.target != 1.0
    }

    /// The bands of the equalizer, in the order the sound passes them
    pub fn set_bands(&mut self, bands: Vec<Band>) {
        // the sound goes on through the filters it has, so a change of a gain does not click
        if bands.len() != self.bands.len() {
            // another number of bands starts from silent filters, so the ones that were heard fade out beside it
            if self.channels > 0 && self.fading.is_none() {
                self.fading = Some(Fading { coefficients: std::mem::take(&mut self.coefficients), history: std::mem::take(&mut self.history), level: 0.0 });
            }
            self.history.clear();
        }
        self.bands = bands;
        self.rate = 0.0;
    }

    /// The factor of the normalization; while playing it is glided to, else taken at once
    pub fn set_gain(&mut self, gain: f64, glide: bool) {
        self.target = gain.max(0.0);
        if !glide {
            self.gain = self.target;
        }
    }

    /// Forgets the sound that passed, for another track
    pub fn reset(&mut self) {
        self.history.clear();
        self.fading = None;
        self.gain = self.target;
    }

    fn prepare(&mut self, rate: f64, channels: usize) {
        if self.rate != rate {
            self.rate = rate;
            self.coefficients = self.bands.iter().map(|band| coefficients(*band, rate)).collect();
        }
        if self.channels != channels {
            self.fading = None;
        }
        if self.channels != channels || self.history.len() != self.bands.len() * channels {
            self.channels = channels;
            self.history = vec![History::default(); self.bands.len() * channels];
        }
    }

    /// Interleaved samples in place: the gain, then the bands one after the other, each in `f32` as between the nodes of Chromium
    pub fn process(&mut self, samples: &mut [f32], rate: f64, channels: usize) {
        self.prepare(rate, channels);
        let step = 1.0 - (-1.0 / (RAMP_SECONDS * rate)).exp();
        for frame in samples.chunks_mut(channels) {
            self.gain += (self.target - self.gain) * step;
            for sample in frame.iter_mut() {
                let scaled = (f64::from(*sample) * self.gain) as f32;
                // a NaN of a damaged file would stay in the history of the filters and the spectrum
                *sample = if scaled.is_finite() { scaled } else { 0.0 };
            }
            self.spectrum.push(frame.iter().sum::<f32>() / channels as f32);
            let level = self.fading.as_mut().map(|fading| {
                fading.level = (fading.level + 1.0 / (CROSSFADE_SECONDS * rate)).min(1.0);
                fading.level as f32
            });
            for (channel, sample) in frame.iter_mut().enumerate() {
                let next = filtered(&self.coefficients, &mut self.history, channels, channel, *sample);
                *sample = match (&mut self.fading, level) {
                    (Some(old), Some(level)) => {
                        let last = filtered(&old.coefficients, &mut old.history, channels, channel, *sample);
                        last + (next - last) * level
                    }
                    _ => next,
                };
            }
            if level == Some(1.0) {
                self.fading = None;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FREQUENCIES: [f64; 10] = [70.0, 180.0, 320.0, 600.0, 1000.0, 3000.0, 6000.0, 12000.0, 14000.0, 16000.0];

    fn bands(gains: [f64; 10]) -> Vec<Band> {
        let kind = |index| match index {
            0 => BandType::Lowshelf,
            9 => BandType::Highshelf,
            _ => BandType::Peaking,
        };
        FREQUENCIES.iter().zip(gains).enumerate().map(|(index, (frequency, gain))| Band { kind: kind(index), frequency: *frequency, gain }).collect()
    }

    fn impulses() -> Vec<f32> {
        let mut samples = vec![0.0; 48];
        samples[0] = 0.5;
        samples[7] = -0.25;
        samples[20] = 0.125;
        samples
    }

    /// What an `OfflineAudioContext` of Chromium at 48 kHz made of `impulses()` with the bass preset
    #[allow(clippy::excessive_precision)]
    const CHROMIUM: [f32; 48] = [
        0.85344553, -0.191405892, -0.303124547, 0.108205907, 0.0845014453, -0.0833823681, -0.0204195157, -0.366869569, 0.111987695, 0.141348422,
        -0.0425222255, -0.0279903114, 0.047064323, 0.0189124122, -0.0171797797, 0.00348324981, 0.0165907033, 0.00633427687, 0.00436911825,
        0.00838420447, 0.220223933, -0.0432352312, -0.0709795728, 0.0317575336, 0.0252486933, -0.0168434344, -0.00128326623, 0.018353112,
        0.00716735143, 0.00032062066, 0.00546937343, 0.00588713866, 0.00349515933, 0.00414993847, 0.00497817853, 0.00454687979, 0.00437570736,
        0.00440211687, 0.00412585866, 0.00391456066, 0.0038544545, 0.00371011626, 0.00353660388, 0.00342151895, 0.00328714494, 0.00311452849,
        0.0029556239, 0.00280839764,
    ];

    #[test]
    fn filters_as_the_nodes_of_chromium_do() {
        let mut effects = Effects::new();
        effects.set_bands(bands([5.0, 4.0, 2.0, -1.0, -2.0, 0.0, 2.0, 4.0, 5.0, 3.5]));
        // two channels of the same sound in two halves, so the history of each is kept apart and between calls
        let mut samples: Vec<f32> = impulses().iter().flat_map(|sample| [*sample, *sample]).collect();
        let (first, second) = samples.split_at_mut(34);
        effects.process(first, 48000.0, 2);
        effects.process(second, 48000.0, 2);
        for (frame, expected) in samples.chunks(2).zip(CHROMIUM) {
            assert!((frame[0] - expected).abs() < 1e-6 && frame[0] == frame[1], "{frame:?} is not {expected}");
        }
    }

    /// The same impulses at 44.1 and 96 kHz from an `OfflineAudioContext` of Electron, see docs/app/native-engine-chromium.md
    #[allow(clippy::excessive_precision)]
    const CHROMIUM_44100: [f32; 24] = [
        0.82937157, -0.22465782, -0.24172468, 0.15321541, 0.012565615, -0.09037564, 0.04142755, -0.36581486, 0.09673961, 0.12852439, -0.05703188,
        -0.0024862634, 0.054932877, -0.005827861, -0.012727301, 0.02067432, 0.009574781, 0.0020473804, 0.010248563, 0.0074188267, 0.2113956,
        -0.050635055, -0.055640295, 0.042173486,
    ];
    #[allow(clippy::excessive_precision)]
    const CHROMIUM_96000: [f32; 24] = [
        0.89506137, 0.09624793, -0.19058682, -0.25931588, -0.16471782, -0.025211249, 0.064500406, -0.37136209, -0.010948118, 0.08750791, 0.1002201,
        0.058133963, 0.0070986757, -0.02105115, -0.020189844, -0.0032376198, 0.012787029, 0.018236488, 0.013462957, 0.0046033883, 0.22152469,
        0.019654529, -0.050375279, -0.064450033,
    ];

    #[test]
    fn filters_as_the_nodes_of_chromium_do_at_other_rates() {
        for (rate, expected) in [(44100.0, CHROMIUM_44100), (96000.0, CHROMIUM_96000)] {
            let mut effects = Effects::new();
            effects.set_bands(bands([5.0, 4.0, 2.0, -1.0, -2.0, 0.0, 2.0, 4.0, 5.0, 3.5]));
            let mut samples = impulses();
            effects.process(&mut samples, rate, 1);
            for (sample, expected) in samples.iter().zip(expected) {
                assert!((sample - expected).abs() < 1e-4, "{rate}: {sample} is not {expected}");
            }
        }
    }

    #[test]
    fn a_flat_equalizer_leaves_every_bit() {
        let mut effects = Effects::new();
        effects.set_bands(bands([0.0; 10]));
        let mut samples = impulses();
        effects.process(&mut samples, 44100.0, 1);
        assert_eq!(samples, impulses());
    }

    #[test]
    fn a_band_over_the_range_of_the_rate_does_what_chromium_does() {
        let low = Band { kind: BandType::Lowshelf, frequency: 70.0, gain: 6.0 };
        assert!((coefficients(low, 100.0)[0] - 10f64.powf(6.0 / 20.0)).abs() < 1e-12);
        assert_eq!(coefficients(Band { kind: BandType::Highshelf, ..low }, 100.0), IDENTITY);
    }

    #[test]
    fn a_sample_that_is_no_number_is_silence_and_the_filters_go_on() {
        let filtered = |first: f32| {
            let mut effects = Effects::new();
            effects.set_bands(bands([5.0; 10]));
            let mut samples = impulses();
            samples[0] = first;
            effects.process(&mut samples, 48000.0, 1);
            samples
        };
        for broken in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
            assert_eq!(filtered(broken), filtered(0.0));
        }
        // finite, but the boost takes it out of the range
        assert!(filtered(f32::MAX).iter().all(|sample| sample.is_finite()));
    }

    #[test]
    fn fades_from_one_number_of_bands_to_another() {
        let mut effects = Effects::new();
        let process = |effects: &mut Effects| {
            let mut samples = [0.5_f32; 20];
            effects.process(&mut samples, 1000.0, 1);
            samples
        };
        process(&mut effects);
        // a low shelf of 6 dB doubles a steady signal once it has settled
        effects.set_bands(vec![Band { kind: BandType::Lowshelf, frequency: 100.0, gain: 6.0 }]);
        let on = process(&mut effects);
        assert!((on[0] - 0.5).abs() < 0.1 && on[19] > 0.6);
        (0..20).for_each(|_| {
            process(&mut effects);
        });
        let settled = process(&mut effects)[19];
        effects.set_bands(Vec::new());
        assert!(effects.is_active());
        let off = process(&mut effects);
        assert!((off[0] - settled).abs() < 0.1 && off[19] == 0.5);
        assert!(!effects.is_active());
    }

    #[test]
    fn takes_a_gain_at_once_or_glides_to_it() {
        let mut effects = Effects::new();
        effects.set_gain(0.5, false);
        let mut samples = [1.0, 1.0];
        effects.process(&mut samples, 1000.0, 1);
        assert_eq!(samples, [0.5, 0.5]);
        effects.set_gain(1.0, true);
        let mut samples = [1.0; 50];
        effects.process(&mut samples, 1000.0, 1);
        // one time constant: about 63 % of the way
        assert!((samples[49] - (1.0 - 0.5 / std::f32::consts::E)).abs() < 1e-3);
        effects.reset();
        let mut samples = [1.0];
        effects.process(&mut samples, 1000.0, 1);
        assert_eq!(samples, [1.0]);
    }
}
