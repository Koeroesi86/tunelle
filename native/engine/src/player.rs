//! The state of the player and the samples it renders. It knows nothing of the output: the file sink and, later, the device call `render`.
use crate::convert::Converter;
use crate::effects::Effects;
use crate::source::HostSource;
use crate::wav::{read_header, sample_value, WavInfo};
use std::fs::File;
use std::io::{self, Cursor, Read, Seek, SeekFrom};

/// The time constant of the glide to another volume while playing
const VOLUME_RAMP_SECONDS: f64 = 0.015;

/// A header that the host's first bytes do not hold within this is not one
const HEADER_LIMIT: u64 = 64 * 1024;

enum Source {
    File(File),
    Host(HostSource),
}

struct Track {
    path: String,
    source: Source,
    /// Unknown until the host has sent the header
    info: Option<WavInfo>,
    position: u64,
    /// The seconds of a seek that came before the header
    seek_to: f64,
    /// A stream of no set length: it has no duration and can not be sought
    live: bool,
    /// The factor of the normalization that takes over with a queued track
    gain: Option<f64>,
    /// The bit depth of the track, when the host said it
    depth: Option<u16>,
}

impl Track {
    fn new(path: &str, source: Source) -> Self {
        Track { path: path.to_string(), source, info: None, position: 0, seek_to: 0.0, live: false, gain: None, depth: None }
    }

    fn file(path: &str) -> io::Result<Self> {
        let mut file = File::open(path)?;
        let length = file.metadata()?.len();
        let info = read_header(&mut file, length)?;
        Ok(Track { info: Some(info), ..Track::new(path, Source::File(file)) })
    }

    /// Without a `size` it is a live stream, whose header says nothing about its length
    fn host(path: &str, id: u64, size: Option<u64>) -> Self {
        Track { live: size.is_none(), ..Track::new(path, Source::Host(HostSource::new(id, size.unwrap_or(u64::MAX)))) }
    }

    /// The bits the output has to hold: those of the track, as the decoder writes 16 bit audio into a 24 bit WAV. Float and unknown depths
    /// are those of the WAV
    fn output_depth(&self) -> Option<u16> {
        let info = self.info?;
        // 1 is the depth of DSD, which is decoded to the depth of its WAV
        Some(self.depth.filter(|depth| *depth >= 8 && !info.float).map_or(info.bits, |depth| depth.min(info.bits)))
    }

    fn want(&mut self) -> Option<(u64, u64, usize)> {
        let Source::Host(host) = &mut self.source else { return None };
        host.want().map(|(offset, bytes)| (host.id, offset, bytes))
    }

    fn is(&self, id: u64) -> bool {
        matches!(&self.source, Source::Host(host) if host.id == id)
    }

    /// The bytes of the host: the format when they complete the header
    fn receive(&mut self, offset: u64, bytes: &[u8]) -> Option<io::Result<WavInfo>> {
        let Source::Host(host) = &mut self.source else { return None };
        host.receive(offset, bytes);
        if self.info.is_some() {
            return None;
        }
        let (size, over, held) = (host.size, host.over, host.held() as u64);
        match read_header(&mut Cursor::new(host.head()), size) {
            Ok(info) => {
                self.info = Some(info);
                host.hold(u64::from(info.sample_rate) * info.frame_size());
                self.seek(self.seek_to);
                Some(Ok(info))
            }
            Err(problem) if over || held >= size.min(HEADER_LIMIT) => Some(Err(problem)),
            Err(_) => None,
        }
    }

    fn seek(&mut self, seconds: f64) {
        let Some(info) = self.info else {
            self.seek_to = seconds;
            return;
        };
        let frame = (seconds.max(0.0) * f64::from(info.sample_rate)).round() as u64;
        self.position = frame.min(info.frames());
        if let Source::Host(host) = &mut self.source {
            host.seek(info.data_start + self.position * info.frame_size());
        }
    }

    fn at_end(&self) -> bool {
        self.info.is_some_and(|info| {
            self.position >= info.frames() || matches!(&self.source, Source::Host(host) if host.over && (host.held() as u64) < info.frame_size())
        })
    }

    /// The rate and channel count of the file
    fn format(&self) -> Option<(u32, u16)> {
        self.info.map(|info| (info.sample_rate, info.channels))
    }

    /// Up to `frames` frames as they are in the file
    fn read(&mut self, frames: usize) -> io::Result<Vec<f64>> {
        let Some(info) = self.info else { return Ok(Vec::new()) };
        let count = (frames as u64).min(info.frames() - self.position.min(info.frames())) as usize;
        let frame_size = info.frame_size() as usize;
        let bytes = match &mut self.source {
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
        Ok(bytes.chunks_exact(width).map(|sample| sample_value(sample, info.bits, info.float)).collect())
    }
}

/// The rate and channel count of the output, and what brings a file of the `from` format to them
struct Output {
    from: (u32, u16),
    to: (u32, u16),
    converter: Converter,
}

pub struct Player {
    current: Option<Track>,
    /// The track that follows without a gap
    next: Option<Track>,
    output: Option<Output>,
    pub effects: Effects,
    pub playing: bool,
    volume: f32,
    /// The volume of the last frame, which glides to `volume`
    applied: f32,
    /// Set by `advance` until the output was brought to the track that took over
    followed: bool,
    /// Whether the output opens again for a track of another depth
    held: bool,
}

impl Player {
    pub fn new() -> Self {
        Player { current: None, next: None, output: None, effects: Effects::new(), playing: false, volume: 1.0, applied: 1.0, followed: false, held: false }
    }

    pub fn load(&mut self, path: &str) -> io::Result<WavInfo> {
        self.stop();
        let track = Track::file(path)?;
        let info = track.info;
        self.current = Some(track);
        info.ok_or_else(|| io::ErrorKind::InvalidData.into())
    }

    /// A track whose bytes the host gives, under its `id`; its header is known once `receive` returns it
    pub fn load_from_host(&mut self, path: &str, id: u64, size: Option<u64>) {
        self.stop();
        self.current = Some(Track::host(path, id, size));
    }

    /// Takes over when the current track ends. A `size` or an `id` is as for `load_from_host`
    pub fn queue(&mut self, path: &str, host: Option<(u64, Option<u64>)>, gain: f64) -> io::Result<()> {
        self.next = None;
        let track = match host {
            Some((id, size)) => Track::host(path, id, size),
            None => Track::file(path)?,
        };
        self.next = Some(Track { gain: Some(gain), ..track });
        Ok(())
    }

    pub fn unqueue(&mut self) {
        self.next = None;
    }

    /// Makes the queued track the current one; the filters go on, so there is no click between them
    pub fn advance(&mut self) -> bool {
        let Some(next) = self.next.take() else { return false };
        if let Some(gain) = next.gain {
            self.effects.set_gain(gain, false);
        }
        self.current = Some(next);
        self.followed = true;
        true
    }

    /// Whether the current track took over from the one before it, which the output goes on with if it can; true once
    pub fn take_followed(&mut self) -> bool {
        std::mem::take(&mut self.followed)
    }

    /// The id of the load, the offset and the number of bytes that the host is asked for now
    pub fn want(&mut self) -> Option<(u64, u64, usize)> {
        self.current.as_mut().and_then(Track::want).or_else(|| self.next.as_mut().and_then(Track::want))
    }

    /// The bytes of the host: once they complete a header, its path, its format, and whether it is the queued track
    pub fn receive(&mut self, id: u64, offset: u64, bytes: &[u8]) -> Option<(String, bool, io::Result<WavInfo>)> {
        let queued = self.next.as_ref().is_some_and(|track| track.is(id));
        let track = if queued { self.next.as_mut() } else { self.current.as_mut().filter(|track| track.is(id)) }?;
        track.receive(offset, bytes).map(|info| (track.path.clone(), queued, info))
    }

    pub fn stop(&mut self) {
        self.current = None;
        self.next = None;
        self.output = None;
        self.followed = false;
        self.effects.reset();
        self.applied = self.volume;
        self.playing = false;
    }

    pub fn loaded(&self) -> bool {
        self.current.is_some()
    }

    pub fn path(&self) -> &str {
        self.current.as_ref().map_or("", |track| &track.path)
    }

    pub fn live(&self) -> bool {
        self.current.as_ref().is_some_and(|track| track.live)
    }

    /// The format of the current track, once its header is known
    pub fn info(&self) -> Option<WavInfo> {
        self.current.as_ref().and_then(|track| track.info)
    }

    /// Of the current track, see `Track::output_depth`
    pub fn depth(&self) -> u16 {
        self.current.as_ref().and_then(Track::output_depth).unwrap_or(0)
    }

    pub fn set_held(&mut self, held: bool) {
        self.held = held;
    }

    /// Of the current track, or of the queued one
    pub fn set_depth(&mut self, depth: Option<u16>, queued: bool) {
        let track = if queued { self.next.as_mut() } else { self.current.as_mut() };
        if let Some(track) = track {
            track.depth = depth;
        }
    }

    pub fn set_volume(&mut self, value: f64) {
        self.volume = value.clamp(0.0, 1.0) as f32;
        // nothing is heard that could jump
        if !self.playing {
            self.applied = self.volume;
        }
    }

    /// The volume on the samples of a file of this rate and channel count, gliding to the one that was set
    fn at_volume(&mut self, read: &[f64], rate: u32, channels: u16) -> Vec<f32> {
        let step = 1.0 - (-1.0 / (VOLUME_RAMP_SECONDS * f64::from(rate))).exp();
        let mut samples: Vec<f32> = read.iter().map(|sample| *sample as f32).collect();
        for frame in samples.chunks_mut(usize::from(channels)) {
            let left = self.volume - self.applied;
            // close enough to arrive, so that full volume leaves the samples alone again
            self.applied = if left.abs() < 1e-4 { self.volume } else { self.applied + left * step as f32 };
            frame.iter_mut().for_each(|sample| *sample *= self.applied);
        }
        samples
    }

    pub fn seek(&mut self, seconds: f64) {
        let Some(track) = self.current.as_mut().filter(|track| !track.live) else { return };
        track.seek(seconds);
        if let Some(output) = self.output.as_mut() {
            output.converter.reset();
        }
    }

    pub fn position(&self) -> f64 {
        self.current.as_ref().and_then(|track| track.info.map(|info| track.position as f64 / f64::from(info.sample_rate))).unwrap_or(0.0)
    }

    /// The format that `render` gives from now on; without one it is that of the file
    pub fn set_output(&mut self, rate: u32, channels: u16) {
        let Some(from) = self.current.as_ref().and_then(Track::format) else { return };
        let to = (rate, channels);
        // the converter of a track of the same format goes on, so nothing is lost between the two
        if !self.output.as_ref().is_some_and(|output| output.from == from && output.to == to) {
            self.output = Some(Output { from, to, converter: Converter::new(from, to) });
        }
    }

    /// The rate and channel count of what `render` gives
    pub fn output_format(&self) -> (u32, u16) {
        self.output.as_ref().map(|output| output.to).or_else(|| self.current.as_ref().and_then(Track::format)).unwrap_or((44100, 1))
    }

    /// At the last frame, or at the last one that the host has
    pub fn at_end(&self) -> bool {
        self.current.as_ref().is_some_and(Track::at_end)
    }

    /// Whether only bytes of the host can make `render` give more; a resampler that holds everything back is no wait
    pub fn awaits_bytes(&self) -> bool {
        let starved = |track: &Track| matches!(&track.source, Source::Host(host) if track.info.is_none_or(|info| (host.held() as u64) < info.frame_size()));
        self.current.as_ref().is_some_and(|track| !track.at_end() && starved(track))
    }

    /// The next frames of the output, interleaved: fewer at the end of the file or of what the host has sent, none at the end or while the bytes are awaited
    pub fn render(&mut self, frames: usize) -> io::Result<Vec<f64>> {
        let Some(track) = self.current.as_mut() else { return Ok(Vec::new()) };
        let read = track.read(frames)?;
        // what nothing changes leaves as it was read, with the bits that `f32` can not hold
        let untouched = self.volume == 1.0 && self.applied == 1.0 && !self.effects.is_active() && self.output.as_ref().is_none_or(|output| output.from == output.to);
        // what the converter holds back is lost unless the queued track goes on in the same converter and stream
        let reopens = |next: &Track| next.format() != track.format() || (self.held && next.output_depth() != track.output_depth());
        let flush = track.at_end() && self.next.as_ref().is_none_or(reopens);
        let format = track.format().unwrap_or((44100, 1));
        let mut samples = self.at_volume(&read, format.0, format.1);
        if let Some(output) = self.output.as_mut() {
            samples = output.converter.process(samples);
            if flush {
                samples.extend(output.converter.flush());
            }
        }
        let (rate, channels) = self.output_format();
        // also for untouched samples, as the spectrum is taken here
        self.effects.process(&mut samples, f64::from(rate), usize::from(channels));
        if untouched {
            return Ok(read.into_iter().map(|sample| if sample.is_finite() { sample } else { 0.0 }).collect());
        }
        // a mix of channels, the gain and the equalizer can go over full scale; bit-perfect output has none of them and is not cut
        let mixed = self.output.as_ref().is_some_and(|output| output.from.1 != output.to.1);
        if mixed || self.effects.is_active() {
            samples.iter_mut().for_each(|sample| *sample = sample.clamp(-1.0, 1.0));
        }
        Ok(samples.into_iter().map(f64::from).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::effects::{Band, BandType};
    use crate::wav::build_wav;

    /// Tests run side by side, so each call writes a file of its own
    fn player_with(frames: &[i16]) -> (Player, std::path::PathBuf) {
        static FILES: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let number = FILES.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("tunelle-engine-{}-{number}.wav", std::process::id()));
        let data: Vec<u8> = frames.iter().flat_map(|sample| sample.to_le_bytes()).collect();
        std::fs::write(&path, build_wav(1, 4, 16, false, &data)).unwrap();
        let mut player = Player::new();
        player.load(path.to_str().unwrap()).unwrap();
        (player, path)
    }

    #[test]
    fn cuts_a_boost_at_full_scale_and_leaves_a_plain_file_alone() {
        let (mut player, path) = player_with(&[24576, -24576]);
        assert_eq!(player.render(2).unwrap(), vec![0.75, -0.75]);
        player.seek(0.0);
        player.effects.set_gain(2.0, false);
        assert_eq!(player.render(2).unwrap(), vec![1.0, -1.0]);
        std::fs::remove_file(path).ok();
    }

    #[test]
    // `wave` is built with the device output only
    #[cfg(feature = "device")]
    fn keeps_every_bit_of_a_32_bit_integer_file_to_the_output_until_something_changes_it() {
        let source = [i32::MIN, i32::MAX, 0x1234_5679, -0x0765_4321, 1];
        let data: Vec<u8> = source.iter().flat_map(|sample| sample.to_le_bytes()).collect();
        let path = std::env::temp_dir().join(format!("tunelle-engine-int32-{}.wav", std::process::id()));
        std::fs::write(&path, build_wav(1, 4, 32, false, &data)).unwrap();
        let mut player = Player::new();
        player.load(path.to_str().unwrap()).unwrap();
        let samples = player.render(source.len()).unwrap();
        let mut bytes = vec![0; data.len()];
        crate::wave::Wave::I32.encode(&samples, &mut bytes);
        assert_eq!(bytes, data);
        player.seek(0.0);
        player.set_volume(0.5);
        assert_eq!(player.render(1).unwrap(), vec![-0.5]);
        std::fs::remove_file(path).unwrap();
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
    fn renders_the_format_of_the_output_to_the_last_frame() {
        let (mut player, path) = player_with(&[8192; 6]);
        // `player_with` writes one channel at 4 Hz
        player.set_output(8, 2);
        let mut frames = 0;
        while !player.at_end() {
            frames += player.render(2).unwrap().len() / 2;
        }
        assert_eq!(frames, 12);
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn goes_on_with_the_queued_track_and_its_gain() {
        let (mut player, path) = player_with(&[16384, 16384]);
        let data: Vec<u8> = [16384i16, -16384].iter().flat_map(|sample| sample.to_le_bytes()).collect();
        let wav = build_wav(1, 4, 16, false, &data);
        player.queue("next", Some((2, Some(wav.len() as u64))), 0.5).unwrap();
        let (id, offset, _) = player.want().unwrap();
        let (name, queued, info) = player.receive(id, offset, &wav).unwrap();
        assert_eq!((name.as_str(), queued, info.is_ok()), ("next", true, true));
        assert_eq!(player.render(8).unwrap(), vec![0.5, 0.5]);
        assert!(player.at_end() && player.advance());
        assert_eq!((player.path(), player.position()), ("next", 0.0));
        assert_eq!(player.render(8).unwrap(), vec![0.25, -0.25]);
        assert!(player.at_end() && !player.advance());
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn resamples_across_two_tracks_of_the_same_rate_as_across_one() {
        let (mut whole, first) = player_with(&[8192; 40]);
        whole.set_output(8, 1);
        let expected = whole.render(40).unwrap();
        let (mut split, second) = player_with(&[8192; 20]);
        split.set_output(8, 1);
        split.queue(second.to_str().unwrap(), None, 1.0).unwrap();
        let mut samples = split.render(20).unwrap();
        assert!(split.advance());
        split.set_output(8, 1);
        samples.extend(split.render(20).unwrap());
        assert_eq!(samples, expected);
        std::fs::remove_file(first).ok();
        std::fs::remove_file(second).ok();
    }

    #[test]
    fn plays_a_queued_track_of_another_rate_at_the_rate_of_the_output_without_a_gap() {
        let (mut player, first) = player_with(&[8192; 40]);
        let second = std::env::temp_dir().join(format!("tunelle-engine-{}-slower.wav", std::process::id()));
        let data: Vec<u8> = [8192i16; 20].iter().flat_map(|sample| sample.to_le_bytes()).collect();
        std::fs::write(&second, build_wav(1, 2, 16, false, &data)).unwrap();
        // `player_with` writes one channel at 4 Hz, the queued track is at 2 Hz
        player.set_output(8, 1);
        player.queue(second.to_str().unwrap(), None, 1.0).unwrap();
        let mut frames = 0;
        while !player.at_end() {
            frames += player.render(16).unwrap().len();
        }
        // the end of the first track is flushed, so all of its 80 frames of the output come before the queued track
        assert_eq!(frames, 80);
        assert!(player.advance());
        player.set_output(8, 1);
        while !player.at_end() {
            frames += player.render(16).unwrap().len();
        }
        // 20 frames at 2 Hz are 80 at 8 Hz, less what the resampler holds back at the very end
        assert!((60..=80).contains(&(frames - 80)), "{frames}");
        std::fs::remove_file(first).ok();
        std::fs::remove_file(second).ok();
    }

    #[test]
    fn waits_for_the_host_only_not_for_the_resampler_of_a_file() {
        let (mut player, path) = player_with(&[8192; 3000]);
        // so far down that the first chunk gives no frame
        player.current.as_mut().unwrap().info.as_mut().unwrap().sample_rate = 768_000;
        player.set_output(44_100, 1);
        assert!(player.render(1024).unwrap().is_empty());
        assert!(!player.awaits_bytes());
        assert!(!player.render(1024).unwrap().is_empty());
        player.load_from_host("station", 1, None);
        assert!(player.awaits_bytes());
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn drops_the_queued_track_on_another_load() {
        let (mut player, path) = player_with(&[1; 7]);
        player.queue(path.to_str().unwrap(), None, 1.0).unwrap();
        player.load(path.to_str().unwrap()).unwrap();
        assert!(!player.advance());
        player.queue(path.to_str().unwrap(), None, 1.0).unwrap();
        player.unqueue();
        assert!(!player.advance());
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn gives_all_of_a_resampled_track_before_one_that_a_held_output_opens_again_for() {
        let path = std::env::temp_dir().join(format!("tunelle-engine-tail-{}.wav", std::process::id()));
        std::fs::write(&path, build_wav(1, 44100, 24, false, &[0; 3000])).unwrap();
        let rendered = |held| {
            let mut player = Player::new();
            player.load(path.to_str().unwrap()).unwrap();
            player.set_output(48000, 1);
            player.set_depth(Some(16), false);
            player.queue(path.to_str().unwrap(), None, 1.0).unwrap();
            player.set_held(held);
            player.render(1000).unwrap().len()
        };
        // 1000 frames at 44.1 kHz are 1089 at 48 kHz, fewer while the converter holds the end back
        assert_eq!(rendered(true), 1089);
        assert!(rendered(false) < 1089);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn asks_the_output_for_the_depth_of_the_track_within_that_of_its_wav() {
        let path = std::env::temp_dir().join(format!("tunelle-engine-depth-{}.wav", std::process::id()));
        std::fs::write(&path, build_wav(1, 44100, 24, false, &[0; 6])).unwrap();
        let mut player = Player::new();
        player.load(path.to_str().unwrap()).unwrap();
        for (said, asked) in [(None, 24), (Some(16), 16), (Some(32), 24), (Some(1), 24)] {
            player.set_depth(said, false);
            assert_eq!(player.depth(), asked);
        }
        player.queue(path.to_str().unwrap(), None, 1.0).unwrap();
        player.set_depth(Some(16), true);
        assert_eq!(player.depth(), 24);
        assert!(player.advance());
        assert_eq!(player.depth(), 16);
        std::fs::remove_file(path).unwrap();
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
    fn glides_to_a_volume_set_while_playing() {
        let (mut player, path) = player_with(&[16384; 40]);
        player.playing = true;
        player.set_volume(0.0);
        let samples = player.at_volume(&[0.5; 200], 1000, 1);
        // one time constant leaves about 37 %, and it arrives at silence
        assert!((samples[14] - 0.5 / std::f32::consts::E).abs() < 1e-3);
        assert_eq!(samples[199], 0.0);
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

    /// What the bit-perfect output of the app sends: volume 1, gain 1, and no bands or flat ones, also after a glide from another gain
    #[test]
    fn leaves_16_and_24_bit_samples_as_they_are_at_full_volume_and_no_gain() {
        let flat = [(BandType::Lowshelf, 70.0), (BandType::Peaking, 1000.0), (BandType::Highshelf, 16000.0)];
        let flat: Vec<Band> = flat.map(|(kind, frequency)| Band { kind, frequency, gain: 0.0 }).to_vec();
        for bits in [16u16, 24] {
            let max = (1i32 << (bits - 1)) - 1;
            let ends = [0, 1, -1, max, -max - 1, max - 1];
            // two seconds of them, which is enough for a glide to end
            let values: Vec<i32> = ends.into_iter().chain((0..88_200).map(|index| (index * 7919) % max - max / 2)).collect();
            let data: Vec<u8> = values.iter().flat_map(|value| value.to_le_bytes()[..usize::from(bits / 8)].to_vec()).collect();
            let path = std::env::temp_dir().join(format!("tunelle-engine-exact-{}-{bits}.wav", std::process::id()));
            std::fs::write(&path, build_wav(1, 44100, bits, false, &data)).unwrap();
            let expected: Vec<f64> = values.iter().map(|value| f64::from(*value) / f64::from(max + 1)).collect();
            let render = |bands: Vec<Band>, from: f64| {
                let mut player = Player::new();
                player.load(path.to_str().unwrap()).unwrap();
                player.set_volume(1.0);
                player.effects.set_bands(bands);
                player.effects.set_gain(from, false);
                player.effects.set_gain(1.0, true);
                player.render(values.len()).unwrap()
            };
            assert!(render(Vec::new(), 1.0) == expected, "{bits} bit without bands");
            assert!(render(flat.clone(), 1.0) == expected, "{bits} bit with flat bands");
            let glided = render(flat.clone(), 0.5);
            assert!(glided[66_150..] == expected[66_150..], "{bits} bit after a glide");
            std::fs::remove_file(path).ok();
        }
    }

    /// The engine renders `f32`, which holds 24 bits: a 32 bit integer sample keeps its upper 24 bits, rounded, and loses at most half a step of the `f32`
    #[test]
    fn keeps_24_bits_of_a_32_bit_integer_sample() {
        let values = [0, 1, -1, 255, 0x1234_5678, -0x1234_5678, i32::MAX - 300, i32::MIN + 300, 0x0100_0080];
        let data: Vec<u8> = values.iter().flat_map(|value| value.to_le_bytes()).collect();
        let path = std::env::temp_dir().join(format!("tunelle-engine-exact-{}-32.wav", std::process::id()));
        std::fs::write(&path, build_wav(1, 44100, 32, false, &data)).unwrap();
        let mut player = Player::new();
        player.load(path.to_str().unwrap()).unwrap();
        player.set_volume(1.0);
        let rendered = player.render(values.len()).unwrap();
        std::fs::remove_file(path).ok();
        for (value, sample) in values.iter().zip(rendered) {
            let back = (sample * 2_147_483_648.0).round() as i64;
            // half of the step of an `f32` at that size, nothing below 2^24
            let half_step = value.unsigned_abs().checked_ilog2().filter(|size| *size >= 24).map_or(0, |size| 1i64 << (size - 24));
            assert!((back - i64::from(*value)).abs() <= half_step, "{value} came back as {back}");
        }
    }

    #[test]
    fn plays_the_bytes_of_the_host_after_a_seek_that_came_before_the_header() {
        let data: Vec<u8> = [16384i16, -16384, 8192].iter().flat_map(|sample| sample.to_le_bytes()).collect();
        let wav = build_wav(1, 4, 16, false, &data);
        let mut player = Player::new();
        player.load_from_host("a", 1, Some(wav.len() as u64));
        player.seek(0.25);
        let (id, offset, _) = player.want().unwrap();
        assert!(player.receive(id, offset, &wav[..20]).is_none());
        let (id, offset, _) = player.want().unwrap();
        assert!(player.receive(id, offset, &wav[20..44]).unwrap().2.is_ok());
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
        player.load_from_host("radio", 1, None);
        player.seek(10.0);
        let (id, offset, _) = player.want().unwrap();
        assert!(player.receive(id, offset, &wav).unwrap().2.is_ok());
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
        player.load_from_host("a", 1, Some(wav.len() as u64));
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
        player.load_from_host("a", 1, Some(12));
        let (old, offset, _) = player.want().unwrap();
        player.load_from_host("b", 2, Some(12));
        assert!(player.receive(old, offset, b"not a wav!!!").is_none());
        let (id, offset, _) = player.want().unwrap();
        assert!(player.receive(id, offset, b"not a wav!!!").unwrap().2.is_err());
    }
}
