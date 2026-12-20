//! The bytes of a WAV that the host has, not a file: the engine asks for them and holds some ahead. See docs/app/native-engine.md.
use std::collections::VecDeque;

/// The seconds held ahead of the position, at least and at most these bytes (see docs/app/native-engine-load.md), and the most one question asks
const SECONDS: u64 = 6;
const AHEAD: usize = 2 * 1024 * 1024;
const MOST: usize = 12 * 1024 * 1024;
const ASK: usize = 256 * 1024;

pub struct HostSource {
    pub id: u64,
    pub size: u64,
    /// The offset of the first byte of `buffer`
    start: u64,
    buffer: VecDeque<u8>,
    asked: Option<u64>,
    ahead: usize,
    /// The host has no more bytes from the end of `buffer`
    pub over: bool,
}

impl HostSource {
    pub fn new(id: u64, size: u64) -> Self {
        HostSource { id, size, start: 0, buffer: VecDeque::new(), asked: None, ahead: AHEAD, over: false }
    }

    /// Holds what `SECONDS` of audio at this many bytes a second take, once the header has said it
    pub fn hold(&mut self, byte_rate: u64) {
        self.ahead = byte_rate.saturating_mul(SECONDS).clamp(AHEAD as u64, MOST as u64) as usize;
    }

    /// The offset and the number of bytes to ask the host for, when there is room and no question waits
    pub fn want(&mut self) -> Option<(u64, usize)> {
        let next = self.start + self.buffer.len() as u64;
        if self.asked.is_some() || self.over || self.buffer.len() >= self.ahead || next >= self.size {
            return None;
        }
        self.asked = Some(next);
        Some((next, ASK.min((self.size - next).try_into().unwrap_or(ASK))))
    }

    /// An answer to a question that a seek made old is dropped; an empty one is the end of the bytes
    pub fn receive(&mut self, offset: u64, bytes: &[u8]) {
        if self.asked != Some(offset) {
            return;
        }
        self.asked = None;
        self.over = bytes.is_empty();
        self.buffer.extend(bytes);
    }

    /// Makes `offset` the first byte; what is held of it stays
    pub fn seek(&mut self, offset: u64) {
        let ahead = offset.checked_sub(self.start).filter(|ahead| *ahead <= self.buffer.len() as u64);
        match ahead {
            Some(ahead) => {
                self.buffer.drain(..ahead as usize);
            }
            None => {
                self.buffer.clear();
                self.asked = None;
                self.over = false;
            }
        }
        self.start = offset;
    }

    pub fn held(&self) -> usize {
        self.buffer.len()
    }

    /// What is held from the start, to read the header
    pub fn head(&mut self) -> &[u8] {
        self.buffer.make_contiguous()
    }

    /// Up to `length` bytes from the start, in whole units; they are no longer held
    pub fn take(&mut self, length: usize, unit: usize) -> Vec<u8> {
        let count = length.min(self.buffer.len()) / unit * unit;
        self.start += count as u64;
        self.buffer.drain(..count).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asks_once_until_it_is_answered() {
        let mut source = HostSource::new(1, 10);
        assert_eq!(source.want(), Some((0, 10)));
        assert_eq!(source.want(), None);
        source.receive(0, &[1, 2, 3]);
        assert_eq!(source.want(), Some((3, 7)));
    }

    #[test]
    fn holds_no_more_than_it_should() {
        let mut source = HostSource::new(1, u64::MAX);
        source.want();
        source.receive(0, &vec![0; AHEAD]);
        assert_eq!(source.want(), None);
        source.take(ASK, 4);
        assert_eq!(source.want(), Some((AHEAD as u64, ASK)));
    }

    #[test]
    fn holds_six_seconds_of_a_high_rate_up_to_a_limit() {
        let held = |byte_rate| {
            let mut source = HostSource::new(1, u64::MAX);
            source.hold(byte_rate);
            source.ahead
        };
        // 44.1 kHz float, 192 kHz of 24 bits, and eight channels of it
        assert_eq!((held(352_800), held(1_152_000), held(4_608_000)), (2_116_800, 6_912_000, MOST));
        assert_eq!(held(88_200), AHEAD);
    }

    #[test]
    fn drops_the_answer_to_an_old_question() {
        let mut source = HostSource::new(1, 100);
        source.want();
        source.seek(50);
        assert_eq!(source.want(), Some((50, 50)));
        source.receive(0, &[1]);
        assert_eq!(source.held(), 0);
        source.receive(50, &[2, 3]);
        assert_eq!(source.take(10, 2), vec![2, 3]);
    }

    #[test]
    fn keeps_what_it_holds_on_a_short_seek_and_gives_whole_units() {
        let mut source = HostSource::new(1, 100);
        source.want();
        source.receive(0, &[0, 1, 2, 3, 4]);
        source.seek(2);
        assert_eq!(source.take(10, 2), vec![2, 3]);
        assert_eq!(source.held(), 1);
    }

    #[test]
    fn an_empty_answer_ends_the_bytes() {
        let mut source = HostSource::new(1, 100);
        source.want();
        source.receive(0, &[]);
        assert!(source.over);
        assert_eq!(source.want(), None);
    }
}
