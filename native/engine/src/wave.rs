//! The sample formats of exclusive output on Windows, apart from `wasapi` so that they are tested on every system.
use cpal::SampleFormat;

/// How one sample lies in the buffer of the device
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Wave {
    F32,
    I32,
    /// 24 bits in the upper part of 32
    I24In32,
    I24,
    I16,
}

impl Wave {
    /// Preferred first
    pub const ALL: [Wave; 5] = [Wave::F32, Wave::I32, Wave::I24In32, Wave::I24, Wave::I16];

    /// What `pick` knows the format as
    pub fn sample_format(self) -> SampleFormat {
        match self {
            Wave::F32 => SampleFormat::F32,
            Wave::I32 => SampleFormat::I32,
            Wave::I24In32 | Wave::I24 => SampleFormat::I24,
            Wave::I16 => SampleFormat::I16,
        }
    }

    pub fn container_bytes(self) -> u16 {
        match self {
            Wave::F32 | Wave::I32 | Wave::I24In32 => 4,
            Wave::I24 => 3,
            Wave::I16 => 2,
        }
    }

    pub fn valid_bits(self) -> u16 {
        match self {
            Wave::F32 | Wave::I32 => 32,
            Wave::I24In32 | Wave::I24 => 24,
            Wave::I16 => 16,
        }
    }

    /// Writes the samples into `bytes`, little endian; an integer format takes the upper bytes of the 32 bit sample, which clips
    pub fn encode(self, samples: &[f64], bytes: &mut [u8]) {
        let width = usize::from(self.container_bytes());
        for (sample, out) in samples.iter().zip(bytes.chunks_exact_mut(width)) {
            let full = (*sample * 2_147_483_648.0) as i32;
            match self {
                Wave::F32 => out.copy_from_slice(&(*sample as f32).to_le_bytes()),
                Wave::I24In32 => out.copy_from_slice(&(full & !0xff).to_le_bytes()),
                _ => out.copy_from_slice(&full.to_le_bytes()[4 - width..]),
            }
        }
    }
}

/// The rates a device is asked about: those of the file and of the system, and the usual ones
pub fn rates(file: u32, default: u32) -> Vec<u32> {
    let mut rates = vec![file, default, 22050, 32000, 44100, 48000, 88200, 96000, 176_400, 192_000, 352_800, 384_000];
    rates.sort_unstable();
    rates.dedup();
    rates
}

/// The period, in units of 100 ns, of a buffer of `frames`: what a device that wants an aligned buffer is opened with again
pub fn aligned_period(frames: u32, rate: u32) -> i64 {
    (10_000_000.0 * f64::from(frames) / f64::from(rate)).round() as i64
}

#[cfg(test)]
mod tests {
    use super::*;

    fn encoded(wave: Wave, sample: f64) -> Vec<u8> {
        let mut bytes = vec![0; usize::from(wave.container_bytes())];
        wave.encode(&[sample], &mut bytes);
        bytes
    }

    #[test]
    fn keeps_the_bits_of_an_integer_sample() {
        let sample = f64::from(0x12_3456) / 8_388_608.0;
        assert_eq!(encoded(Wave::I32, sample), [0x00, 0x56, 0x34, 0x12]);
        assert_eq!(encoded(Wave::I24In32, sample), [0x00, 0x56, 0x34, 0x12]);
        assert_eq!(encoded(Wave::I24, sample), [0x56, 0x34, 0x12]);
        assert_eq!(encoded(Wave::I16, f64::from(-0x1234) / 32768.0), (-0x1234_i16).to_le_bytes());
        assert_eq!(encoded(Wave::F32, sample), (sample as f32).to_le_bytes());
    }

    #[test]
    fn clips_what_is_over_full_scale() {
        assert_eq!(encoded(Wave::I16, 1.5), i16::MAX.to_le_bytes());
        assert_eq!(encoded(Wave::I16, -1.5), i16::MIN.to_le_bytes());
        assert_eq!(encoded(Wave::I32, 1.0), i32::MAX.to_le_bytes());
        assert_eq!(encoded(Wave::I24In32, 1.0), [0x00, 0xff, 0xff, 0x7f]);
    }

    #[test]
    fn names_the_formats_in_the_order_that_is_preferred() {
        let described = Wave::ALL.map(|wave| (wave.sample_format(), wave.valid_bits(), wave.container_bytes() * 8));
        assert_eq!(
            described,
            [
                (SampleFormat::F32, 32, 32),
                (SampleFormat::I32, 32, 32),
                (SampleFormat::I24, 24, 32),
                (SampleFormat::I24, 24, 24),
                (SampleFormat::I16, 16, 16)
            ]
        );
    }

    #[test]
    fn asks_about_each_rate_once() {
        assert_eq!(rates(44100, 48000).iter().filter(|rate| **rate == 44100).count(), 1);
        assert!(rates(11025, 48000).contains(&11025));
    }

    #[test]
    fn rounds_the_period_of_an_aligned_buffer() {
        assert_eq!(aligned_period(448, 44100), 101_587);
        assert_eq!(aligned_period(480, 48000), 100_000);
    }

    #[test]
    fn keeps_the_samples_of_a_16_and_a_24_bit_track_in_a_format_of_that_depth() {
        for (wave, bits) in [(Wave::I16, 16), (Wave::I24, 24)] {
            let max = (1i32 << (bits - 1)) - 1;
            let values = [-max - 1, -1, 0, 1, max];
            let samples = values.map(|value| f64::from(value) / f64::from(max + 1));
            let width = usize::from(wave.container_bytes());
            let mut bytes = vec![0; values.len() * width];
            wave.encode(&samples, &mut bytes);
            let expected: Vec<u8> = values.iter().flat_map(|value| value.to_le_bytes()[..width].to_vec()).collect();
            assert_eq!(bytes, expected);
        }
    }
}
