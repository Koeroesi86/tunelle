//! Reads the header of the WAV that ffmpeg writes (see docs/app/native-engine.md): PCM of 16, 24 or 32 bits or float, RIFF or RF64.
use std::io::{self, Read, Seek, SeekFrom};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WavInfo {
    pub channels: u16,
    pub sample_rate: u32,
    pub bits: u16,
    pub float: bool,
    pub data_start: u64,
    pub data_len: u64,
}

impl WavInfo {
    pub fn frame_size(&self) -> u64 {
        u64::from(self.channels) * u64::from(self.bits / 8)
    }

    pub fn frames(&self) -> u64 {
        self.data_len / self.frame_size()
    }

    pub fn duration(&self) -> f64 {
        self.frames() as f64 / f64::from(self.sample_rate)
    }
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message.to_string())
}

/// `length` is the size of the whole file, which `reader` may hold only the start of
pub fn read_header<R: Read + Seek>(reader: &mut R, length: u64) -> io::Result<WavInfo> {
    reader.seek(SeekFrom::Start(0))?;
    let mut riff = [0u8; 12];
    reader.read_exact(&mut riff)?;
    if (&riff[0..4] != b"RIFF" && &riff[0..4] != b"RF64") || &riff[8..12] != b"WAVE" {
        return Err(invalid("not a WAV file"));
    }
    let mut format: Option<(u16, u16, u32, u16)> = None;
    let mut data_size_64: Option<u64> = None;
    loop {
        let mut head = [0u8; 8];
        reader.read_exact(&mut head).map_err(|_| invalid("no data chunk"))?;
        let size = u64::from(u32::from_le_bytes([head[4], head[5], head[6], head[7]]));
        let body = reader.stream_position()?;
        match &head[0..4] {
            b"ds64" => {
                let mut ds = [0u8; 16];
                reader.read_exact(&mut ds)?;
                data_size_64 = Some(u64::from_le_bytes(ds[8..16].try_into().map_err(|_| invalid("ds64"))?));
            }
            b"fmt " => {
                let mut fmt = [0u8; 16];
                reader.read_exact(&mut fmt)?;
                let tag = u16::from_le_bytes([fmt[0], fmt[1]]);
                let channels = u16::from_le_bytes([fmt[2], fmt[3]]);
                let rate = u32::from_le_bytes([fmt[4], fmt[5], fmt[6], fmt[7]]);
                let bits = u16::from_le_bytes([fmt[14], fmt[15]]);
                // 0xFFFE is WAVE_FORMAT_EXTENSIBLE: the real tag is the first two bytes of the sub format
                let tag = if tag == 0xFFFE && size >= 26 {
                    let mut ext = [0u8; 10];
                    reader.read_exact(&mut ext)?;
                    u16::from_le_bytes([ext[8], ext[9]])
                } else {
                    tag
                };
                format = Some((tag, channels, rate, bits));
            }
            b"data" => {
                let (tag, channels, sample_rate, bits) = format.ok_or_else(|| invalid("data before fmt"))?;
                let float = match (tag, bits) {
                    (1, 16 | 24 | 32) => false,
                    (3, 32) => true,
                    _ => return Err(invalid("unsupported sample format")),
                };
                if channels == 0 || sample_rate == 0 {
                    return Err(invalid("empty format"));
                }
                let available = length.saturating_sub(body);
                // a size of 0xFFFFFFFF in a RF64 file is in ds64, and a stream that was cut short has less than it says
                let declared = if size == u64::from(u32::MAX) { data_size_64.unwrap_or(available) } else { size };
                let info = WavInfo { channels, sample_rate, bits, float, data_start: body, data_len: declared.min(available) };
                return Ok(WavInfo { data_len: info.frames() * info.frame_size(), ..info });
            }
            _ => {}
        }
        // chunks are padded to an even size
        reader.seek(SeekFrom::Start(body + size + (size & 1)))?;
    }
}

/// The value of one sample as the audio graph of Chromium makes it: `sample / 2^(bits - 1)`, in `f64` so that all bits of a 32 bit integer stay
pub fn sample_value(bytes: &[u8], bits: u16, float: bool) -> f64 {
    match (bits, float) {
        (32, true) => f64::from(f32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])),
        (16, _) => f64::from(i16::from_le_bytes([bytes[0], bytes[1]])) / 32768.0,
        (24, _) => f64::from(i32::from_le_bytes([0, bytes[0], bytes[1], bytes[2]]) >> 8) / 8_388_608.0,
        _ => f64::from(i32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])) / 2_147_483_648.0,
    }
}

#[cfg(test)]
pub fn build_wav(channels: u16, rate: u32, bits: u16, float: bool, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data.len() as u32).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&(if float { 3u16 } else { 1u16 }).to_le_bytes());
    out.extend_from_slice(&channels.to_le_bytes());
    out.extend_from_slice(&rate.to_le_bytes());
    out.extend_from_slice(&(rate * u32::from(channels) * u32::from(bits / 8)).to_le_bytes());
    out.extend_from_slice(&(channels * (bits / 8)).to_le_bytes());
    out.extend_from_slice(&bits.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(data);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn read_all(bytes: Vec<u8>) -> io::Result<WavInfo> {
        let length = bytes.len() as u64;
        read_header(&mut Cursor::new(bytes), length)
    }

    #[test]
    fn reads_a_pcm_header() {
        let data = vec![0u8; 6 * 4];
        let info = read_all(build_wav(2, 44100, 24, false, &data)).unwrap();
        assert_eq!((info.channels, info.sample_rate, info.bits, info.float), (2, 44100, 24, false));
        assert_eq!((info.data_start, info.frames()), (44, 4));
    }

    #[test]
    fn clips_a_size_that_is_longer_than_the_file() {
        let mut wav = build_wav(2, 48000, 16, false, &[0u8; 8]);
        wav[40..44].copy_from_slice(&1000u32.to_le_bytes());
        assert_eq!(read_all(wav).unwrap().frames(), 2);
    }

    #[test]
    fn takes_the_size_of_rf64_from_ds64() {
        let mut wav = Vec::new();
        wav.extend_from_slice(b"RF64");
        wav.extend_from_slice(&u32::MAX.to_le_bytes());
        wav.extend_from_slice(b"WAVEds64");
        wav.extend_from_slice(&28u32.to_le_bytes());
        wav.extend_from_slice(&[0u8; 8]);
        wav.extend_from_slice(&8u64.to_le_bytes());
        wav.extend_from_slice(&[0u8; 12]);
        wav.extend_from_slice(&build_wav(2, 48000, 16, false, &[0u8; 8])[12..]);
        let at = wav.len() - 12;
        wav[at + 4..at + 8].copy_from_slice(&u32::MAX.to_le_bytes());
        assert_eq!(read_all(wav).unwrap().frames(), 2);
    }

    #[test]
    fn refuses_what_is_not_pcm() {
        assert!(read_all(b"not a wav at all".to_vec()).is_err());
        assert!(read_all(build_wav(2, 44100, 8, false, &[0u8; 4])).is_err());
    }

    #[test]
    fn converts_samples_as_the_audio_graph_does() {
        assert_eq!(sample_value(&0x7FFFi16.to_le_bytes(), 16, false), 32767.0 / 32768.0);
        assert_eq!(sample_value(&[0x00, 0x00, 0x80], 24, false), -1.0);
        assert_eq!(sample_value(&[0xFF, 0xFF, 0x7F], 24, false), 8_388_607.0 / 8_388_608.0);
        assert_eq!(sample_value(&0.25f32.to_le_bytes(), 32, true), 0.25);
    }
}
