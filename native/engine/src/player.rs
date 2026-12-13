//! The state of the player and the samples it renders. It knows nothing of the output: the file sink and, later, the device call `render`.
use crate::wav::{read_header, sample_to_f32, WavInfo};
use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};

pub struct Player {
    file: Option<File>,
    info: Option<WavInfo>,
    position: u64,
    pub playing: bool,
    volume: f32,
}

impl Player {
    pub fn new() -> Self {
        Player { file: None, info: None, position: 0, playing: false, volume: 1.0 }
    }

    pub fn load(&mut self, path: &str) -> io::Result<WavInfo> {
        let mut file = File::open(path)?;
        let info = read_header(&mut file)?;
        self.file = Some(file);
        self.info = Some(info);
        self.position = 0;
        self.playing = false;
        Ok(info)
    }

    pub fn stop(&mut self) {
        self.file = None;
        self.info = None;
        self.position = 0;
        self.playing = false;
    }

    pub fn loaded(&self) -> bool {
        self.info.is_some()
    }

    pub fn set_volume(&mut self, value: f64) {
        self.volume = value.clamp(0.0, 1.0) as f32;
    }

    pub fn seek(&mut self, seconds: f64) {
        if let Some(info) = self.info {
            let frame = (seconds.max(0.0) * f64::from(info.sample_rate)).round() as u64;
            self.position = frame.min(info.frames());
        }
    }

    pub fn position(&self) -> f64 {
        self.info.map_or(0.0, |info| self.position as f64 / f64::from(info.sample_rate))
    }

    pub fn sample_rate(&self) -> f64 {
        self.info.map_or(44100.0, |info| f64::from(info.sample_rate))
    }

    pub fn at_end(&self) -> bool {
        self.info.is_some_and(|info| self.position >= info.frames())
    }

    /// The next frames as interleaved `f32`, fewer at the end of the file and none at the end
    pub fn render(&mut self, frames: usize) -> io::Result<Vec<f32>> {
        let (Some(info), Some(file)) = (self.info, self.file.as_mut()) else { return Ok(Vec::new()) };
        let count = (frames as u64).min(info.frames() - self.position.min(info.frames())) as usize;
        let frame_size = info.frame_size() as usize;
        let mut bytes = vec![0u8; count * frame_size];
        file.seek(SeekFrom::Start(info.data_start + self.position * info.frame_size()))?;
        file.read_exact(&mut bytes)?;
        self.position += count as u64;
        let width = usize::from(info.bits / 8);
        Ok(bytes.chunks_exact(width).map(|sample| sample_to_f32(sample, info.bits, info.float) * self.volume).collect())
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
}
