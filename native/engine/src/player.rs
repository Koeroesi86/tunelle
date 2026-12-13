//! The state of the player and the samples it renders. It knows nothing of the output: the file sink and, later, the device call `render`.
use crate::effects::Effects;
use crate::source::HostSource;
use crate::wav::{read_header, sample_to_f32, WavInfo};
use std::fs::File;
use std::io::{self, Cursor, Read, Seek, SeekFrom};

/// A header that the host's first bytes do not hold within this is not one
const HEADER_LIMIT: u64 = 64 * 1024;

enum Source {
    File(File),
    Host(HostSource),
}

pub struct Player {
    source: Option<Source>,
    info: Option<WavInfo>,
    position: u64,
    /// The seconds of a seek that came before the header of a track of the host
    seek_to: f64,
    loads: u64,
    /// A stream of no set length: it has no duration and can not be sought
    pub live: bool,
    pub effects: Effects,
    pub playing: bool,
    volume: f32,
}

impl Player {
    pub fn new() -> Self {
        Player { source: None, info: None, position: 0, seek_to: 0.0, loads: 0, live: false, effects: Effects::new(), playing: false, volume: 1.0 }
    }

    pub fn load(&mut self, path: &str) -> io::Result<WavInfo> {
        self.stop();
        let mut file = File::open(path)?;
        let length = file.metadata()?.len();
        let info = read_header(&mut file, length)?;
        self.source = Some(Source::File(file));
        self.info = Some(info);
        Ok(info)
    }

    /// A track of `size` bytes that the host gives; its header is known once `receive` returns it
    pub fn load_from_host(&mut self, size: u64) {
        self.stop();
        self.loads += 1;
        self.source = Some(Source::Host(HostSource::new(self.loads, size)));
    }

    /// A WAV that goes on until the host has no more: the sizes in its header say nothing
    pub fn load_live(&mut self) {
        self.load_from_host(u64::MAX);
        self.live = true;
    }

    /// The id of the load, the offset and the number of bytes that the host is asked for now
    pub fn want(&mut self) -> Option<(u64, u64, usize)> {
        let Some(Source::Host(host)) = self.source.as_mut() else { return None };
        host.want().map(|(offset, bytes)| (host.id, offset, bytes))
    }

    /// The bytes of the host: the format when they complete the header
    pub fn receive(&mut self, id: u64, offset: u64, bytes: &[u8]) -> Option<io::Result<WavInfo>> {
        let Some(Source::Host(host)) = self.source.as_mut().filter(|source| matches!(source, Source::Host(host) if host.id == id)) else { return None };
        host.receive(offset, bytes);
        if self.info.is_some() {
            return None;
        }
        let (size, over, held) = (host.size, host.over, host.held() as u64);
        match read_header(&mut Cursor::new(host.head()), size) {
            Ok(info) => {
                self.info = Some(info);
                self.seek(self.seek_to);
                Some(Ok(info))
            }
            Err(problem) if over || held >= size.min(HEADER_LIMIT) => Some(Err(problem)),
            Err(_) => None,
        }
    }

    pub fn stop(&mut self) {
        self.source = None;
        self.info = None;
        self.position = 0;
        self.seek_to = 0.0;
        self.live = false;
        self.effects.reset();
        self.playing = false;
    }

    pub fn loaded(&self) -> bool {
        self.source.is_some()
    }

    pub fn set_volume(&mut self, value: f64) {
        self.volume = value.clamp(0.0, 1.0) as f32;
    }

    pub fn seek(&mut self, seconds: f64) {
        if self.live {
            return;
        }
        let Some(info) = self.info else {
            self.seek_to = seconds;
            return;
        };
        let frame = (seconds.max(0.0) * f64::from(info.sample_rate)).round() as u64;
        self.position = frame.min(info.frames());
        if let Some(Source::Host(host)) = self.source.as_mut() {
            host.seek(info.data_start + self.position * info.frame_size());
        }
    }

    pub fn position(&self) -> f64 {
        self.info.map_or(0.0, |info| self.position as f64 / f64::from(info.sample_rate))
    }

    pub fn sample_rate(&self) -> f64 {
        self.info.map_or(44100.0, |info| f64::from(info.sample_rate))
    }

    pub fn channels(&self) -> usize {
        self.info.map_or(1, |info| usize::from(info.channels))
    }

    /// At the last frame, or at the last one that the host has
    pub fn at_end(&self) -> bool {
        self.info.is_some_and(|info| {
            self.position >= info.frames() || matches!(&self.source, Some(Source::Host(host)) if host.over && (host.held() as u64) < info.frame_size())
        })
    }

    /// The next frames as interleaved `f32`: fewer at the end of the file or of what the host has sent, none at the end or while the bytes are awaited
    pub fn render(&mut self, frames: usize) -> io::Result<Vec<f32>> {
        let (Some(info), Some(source)) = (self.info, self.source.as_mut()) else { return Ok(Vec::new()) };
        let count = (frames as u64).min(info.frames() - self.position.min(info.frames())) as usize;
        let frame_size = info.frame_size() as usize;
        let bytes = match source {
            Source::File(file) => {
                let mut bytes = vec![0u8; count * frame_size];
                file.seek(SeekFrom::Start(info.data_start + self.position * info.frame_size()))?;
                file.read_exact(&mut bytes)?;
                bytes
            }
            Source::Host(host) => {
                host.seek(info.data_start + self.position * info.frame_size());
                host.take(count * frame_size, frame_size)
            }
        };
        self.position += (bytes.len() / frame_size) as u64;
        let width = usize::from(info.bits / 8);
        let mut samples: Vec<f32> = bytes.chunks_exact(width).map(|sample| sample_to_f32(sample, info.bits, info.float) * self.volume).collect();
        self.effects.process(&mut samples, f64::from(info.sample_rate), usize::from(info.channels));
        Ok(samples)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wav::build_wav;

    fn player_with(frames: &[i16]) -> (Player, std::path::PathBuf) {
        let path = std::env::temp_dir().join(format!("tunelle-engine-{}-{}.wav", std::process::id(), frames.len()));
        let data: Vec<u8> = frames.iter().flat_map(|sample| sample.to_le_bytes()).collect();
        std::fs::write(&path, build_wav(1, 4, 16, false, &data)).unwrap();
        let mut player = Player::new();
        player.load(path.to_str().unwrap()).unwrap();
        (player, path)
    }

    #[test]
    fn renders_in_order_and_ends() {
        let (mut player, path) = player_with(&[16384, -16384, 8192]);
        assert_eq!(player.render(2).unwrap(), vec![0.5, -0.5]);
        assert!(!player.at_end());
        assert_eq!(player.render(5).unwrap(), vec![0.25]);
        assert!(player.at_end());
        assert!(player.render(1).unwrap().is_empty());
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn seeks_inside_the_file_only() {
        let (mut player, path) = player_with(&[1, 2, 3, 4, 5]);
        player.seek(0.5);
        assert_eq!(player.position(), 0.5);
        assert_eq!(player.render(1).unwrap().len(), 1);
        player.seek(100.0);
        assert!(player.at_end());
        player.seek(-3.0);
        assert_eq!(player.position(), 0.0);
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn volume_scales_and_is_clamped() {
        let (mut player, path) = player_with(&[16384, 16384, 16384, 16384]);
        player.set_volume(0.5);
        assert_eq!(player.render(1).unwrap(), vec![0.25]);
        player.set_volume(7.0);
        assert_eq!(player.render(1).unwrap(), vec![0.5]);
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn plays_the_bytes_of_the_host_after_a_seek_that_came_before_the_header() {
        let data: Vec<u8> = [16384i16, -16384, 8192].iter().flat_map(|sample| sample.to_le_bytes()).collect();
        let wav = build_wav(1, 4, 16, false, &data);
        let mut player = Player::new();
        player.load_from_host(wav.len() as u64);
        player.seek(0.25);
        let (id, offset, _) = player.want().unwrap();
        assert!(player.receive(id, offset, &wav[..20]).is_none());
        let (id, offset, _) = player.want().unwrap();
        assert!(player.receive(id, offset, &wav[20..44]).unwrap().is_ok());
        assert!(player.render(8).unwrap().is_empty());
        assert!(!player.at_end());
        let (id, offset, _) = player.want().unwrap();
        assert_eq!(offset, 46);
        player.receive(id, offset, &wav[46..]);
        assert_eq!(player.render(8).unwrap(), vec![-0.5, 0.25]);
        assert!(player.at_end());
    }

    #[test]
    fn plays_a_live_stream_of_no_set_length_and_does_not_seek_it() {
        let mut wav = build_wav(1, 4, 16, false, &[0, 64, 0, 192]);
        // the sizes that ffmpeg writes to a pipe
        wav[4..8].copy_from_slice(&u32::MAX.to_le_bytes());
        wav[40..44].copy_from_slice(&u32::MAX.to_le_bytes());
        let mut player = Player::new();
        player.load_live();
        player.seek(10.0);
        let (id, offset, _) = player.want().unwrap();
        assert!(player.receive(id, offset, &wav).unwrap().is_ok());
        player.seek(10.0);
        assert_eq!(player.position(), 0.0);
        assert_eq!(player.render(8).unwrap(), vec![0.5, -0.5]);
        assert!(!player.at_end());
        let (id, offset, _) = player.want().unwrap();
        player.receive(id, offset, &[]);
        assert!(player.at_end());
    }

    #[test]
    fn ends_where_the_bytes_of_the_host_end() {
        let wav = build_wav(1, 4, 16, false, &[0u8; 8]);
        let mut player = Player::new();
        player.load_from_host(wav.len() as u64);
        let (id, offset, _) = player.want().unwrap();
        player.receive(id, offset, &wav[..46]);
        assert_eq!(player.render(8).unwrap(), vec![0.0]);
        let (id, offset, _) = player.want().unwrap();
        player.receive(id, offset, &[]);
        assert!(player.at_end());
    }

    #[test]
    fn refuses_bytes_of_the_host_that_are_no_wav_and_ignores_an_old_load() {
        let mut player = Player::new();
        player.load_from_host(12);
        let (old, offset, _) = player.want().unwrap();
        player.load_from_host(12);
        assert!(player.receive(old, offset, b"not a wav!!!").is_none());
        let (id, offset, _) = player.want().unwrap();
        assert!(player.receive(id, offset, b"not a wav!!!").unwrap().is_err());
    }
}
