//! The end of the last track, which is said once its queued samples have been heard. See docs/app/native-engine.md
use crate::protocol::{Command, Event};
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

#[derive(Default)]
pub struct Tail {
    /// When `ended` is said
    due: Option<Instant>,
    /// A pause came first, which holds the samples
    held: bool,
}

impl Tail {
    pub fn start(&mut self, wait: Duration) {
        *self = Tail { due: Some(Instant::now() + wait), held: false };
    }

    pub fn pause(&mut self) {
        self.held = self.due.take().is_some() || self.held;
    }

    /// The samples that a pause held play on
    pub fn resume(&mut self, wait: Duration) {
        if self.held {
            self.start(wait);
        }
    }

    /// Lets go of the end, for another track or another place; true when it was being heard
    pub fn cancel(&mut self) -> bool {
        std::mem::take(self).due.is_some()
    }

    /// The next command while nothing is rendered; none once the end is due, which is said then
    pub fn wait(&mut self, commands: &Receiver<Command>) -> Option<Command> {
        let Some(due) = self.due else { return commands.recv().ok().or(Some(Command::Quit)) };
        match commands.recv_timeout(due.saturating_duration_since(Instant::now())) {
            Ok(command) => Some(command),
            Err(RecvTimeoutError::Disconnected) => Some(Command::Quit),
            Err(RecvTimeoutError::Timeout) => {
                self.due = None;
                crate::emit(&Event::Ended);
                None
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::channel;

    const LONG: Duration = Duration::from_secs(60);

    #[test]
    fn takes_a_command_before_the_end_is_due() {
        let (sender, receiver) = channel();
        let mut tail = Tail::default();
        tail.start(LONG);
        sender.send(Command::Pause).unwrap();
        assert!(matches!(tail.wait(&receiver), Some(Command::Pause)));
        assert!(tail.cancel());
    }

    #[test]
    fn says_the_end_once_it_is_due() {
        let (_sender, receiver) = channel();
        let mut tail = Tail::default();
        tail.start(Duration::ZERO);
        assert!(tail.wait(&receiver).is_none());
        assert!(!tail.cancel());
    }

    #[test]
    fn holds_the_end_over_a_pause() {
        let mut tail = Tail::default();
        tail.resume(LONG);
        assert!(!tail.cancel());
        tail.start(LONG);
        tail.pause();
        tail.pause();
        assert!(tail.due.is_none());
        tail.resume(LONG);
        assert!(tail.cancel());
    }
}
