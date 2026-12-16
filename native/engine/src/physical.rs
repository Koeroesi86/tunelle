//! The choice of the physical format of a macOS device, apart from `hog` so that it is tested on every system.
use crate::device::pick_format;
use cpal::SampleFormat;

/// One physical format a stream of a device offers
#[derive(Debug, Clone, Copy)]
pub struct Physical {
    pub format: SampleFormat,
    pub channels: u32,
    pub min: f64,
    pub max: f64,
}

/// The index of the format to set for a track of `bits` bits at `rate`, keeping the channels of the stream
pub fn choose(available: &[Physical], rate: u32, channels: u32, bits: u16) -> Option<usize> {
    let fits = |one: &Physical| one.channels == channels && (one.min..=one.max).contains(&f64::from(rate));
    let supported: Vec<SampleFormat> = available.iter().filter(|one| fits(one)).map(|one| one.format).collect();
    let picked = pick_format(&supported, bits, true)?;
    available.iter().position(|one| fits(one) && one.format == picked)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one(format: SampleFormat, channels: u32, rate: f64) -> Physical {
        Physical { format, channels, min: rate, max: rate }
    }

    #[test]
    fn chooses_the_depth_of_the_track_at_its_rate_and_the_channels_of_the_stream() {
        use SampleFormat::{I16, I24};
        let available = [one(I16, 2, 44100.0), one(I24, 8, 44100.0), one(I24, 2, 48000.0), one(I24, 2, 44100.0)];
        assert_eq!(choose(&available, 44100, 2, 16), Some(0));
        assert_eq!(choose(&available, 44100, 2, 24), Some(3));
        assert_eq!(choose(&available, 48000, 2, 16), Some(2));
    }

    #[test]
    fn has_no_format_for_a_track_deeper_than_the_device() {
        let available = [one(SampleFormat::I16, 2, 44100.0)];
        assert_eq!(choose(&available, 44100, 2, 24), None);
        assert_eq!(choose(&available, 96000, 2, 16), None);
    }
}
