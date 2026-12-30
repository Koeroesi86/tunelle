//! The device list of Linux: the outputs of the sound server, which ALSA does not know (Bluetooth), and the ALSA devices that the
//! engine can hold, without the HDMI ports that have no screen. See docs/app/native-engine-device.md.
use crate::protocol::DeviceInfo;
use alsa::ctl::{ElemIface, ElemId};
use alsa::hctl::HCtl;
use cpal::traits::{DeviceTrait, HostTrait};
use cpal::Host;
use std::sync::{Mutex, PoisonError};

/// In front of the id of an output of the sound server
pub const SERVER: &str = "pulse:";
/// The ALSA devices that play on the sound server: the first on the sink of `PULSE_SINK`, the other on the one of `PIPEWIRE_NODE`
const PLUGINS: [&str; 2] = ["alsa:pulse", "alsa:pipewire"];

/// The connection to the sound server, kept as cpal does not close one that is dropped: its threads and files stay
static HOST: Mutex<Option<Host>> = Mutex::new(None);

/// The outputs of the sound server with the names it gives them, empty where none answers
pub fn sinks() -> Vec<DeviceInfo> {
    let mut kept = HOST.lock().unwrap_or_else(PoisonError::into_inner);
    // the connection of before fails after the server has restarted, which a new one does not
    let asked = kept.as_ref().and_then(|host| host.output_devices().ok()).or_else(|| {
        *kept = cpal::host_from_id(cpal::HostId::PulseAudio).ok();
        kept.as_ref()?.output_devices().ok()
    });
    let Some(devices) = asked else { return Vec::new() };
    devices.filter_map(|device| device.id().ok().map(|id| DeviceInfo { id: format!("{SERVER}{}", id.id()), label: device.to_string() })).collect()
}

/// The card and device number of `alsa:hw:CARD=0,DEV=3` and its `plughw:` form
fn numbers(id: &str) -> Option<(&str, u32)> {
    let (card, device) = id.strip_prefix("alsa:hw:CARD=").or_else(|| id.strip_prefix("alsa:plughw:CARD="))?.split_once(",DEV=")?;
    Some((card, device.parse().ok()?))
}

/// False for an HDMI or DisplayPort device with nothing on it, whose `ELD` control is empty. Other devices have no such control
pub fn is_plugged(id: &str) -> bool {
    let Some((card, device)) = numbers(id) else { return true };
    let mut eld = ElemId::new(ElemIface::PCM);
    eld.set_device(device);
    eld.set_name(c"ELD");
    let Ok(controls) = HCtl::new(&format!("hw:{card}"), false) else { return true };
    if controls.load().is_err() {
        return true;
    }
    controls.find_elem(&eld).and_then(|elem| elem.info().ok()).is_none_or(|info| info.get_count() > 0)
}

/// The first plugin that is installed: a system with PipeWire can have either one only
pub fn plugin(alsa: &[DeviceInfo]) -> Option<&'static str> {
    PLUGINS.into_iter().find(|plugin| alsa.iter().any(|device| device.id == *plugin))
}

/// With a sound server: its outputs and the `hw:` devices. Without one, or without a plugin to play on it: the devices of ALSA
pub fn offer(alsa: Vec<DeviceInfo>, sinks: Vec<DeviceInfo>, plugged: impl Fn(&str) -> bool) -> Vec<DeviceInfo> {
    let server = !sinks.is_empty() && plugin(&alsa).is_some();
    let kept = alsa.into_iter().filter(|device| plugged(&device.id));
    if !server {
        return kept.collect();
    }
    sinks.into_iter().chain(kept.filter(|device| device.id.starts_with("alsa:hw:"))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn named(ids: &[&str]) -> Vec<DeviceInfo> {
        ids.iter().map(|id| DeviceInfo { id: (*id).into(), label: (*id).into() }).collect()
    }

    #[test]
    fn offers_the_outputs_of_the_sound_server_and_the_plugged_in_hw_devices() {
        let alsa = named(&["alsa:null", "alsa:pulse", "alsa:hw:CARD=0,DEV=3", "alsa:plughw:CARD=2,DEV=0", "alsa:hw:CARD=2,DEV=0"]);
        let offered = offer(alsa, named(&["pulse:bluez_output.1"]), |id| id != "alsa:hw:CARD=0,DEV=3");
        assert_eq!(offered, named(&["pulse:bluez_output.1", "alsa:hw:CARD=2,DEV=0"]));
    }

    #[test]
    fn offers_the_devices_of_alsa_where_the_sound_server_can_not_be_played_on() {
        let alsa = || named(&["alsa:default", "alsa:hw:CARD=0,DEV=3"]);
        assert_eq!(offer(alsa(), named(&["pulse:a"]), |_| true), alsa());
        assert_eq!(offer(named(&["alsa:pulse"]), Vec::new(), |_| true), named(&["alsa:pulse"]));
    }

    #[test]
    fn plays_on_the_sound_server_through_the_plugin_that_is_installed() {
        assert_eq!(plugin(&named(&["alsa:default", "alsa:pipewire"])), Some("alsa:pipewire"));
        assert_eq!(plugin(&named(&["alsa:pipewire", "alsa:pulse"])), Some("alsa:pulse"));
        assert_eq!(plugin(&named(&["alsa:default"])), None);
    }

    #[test]
    fn reads_the_card_and_device_of_a_hw_id_only() {
        assert_eq!(numbers("alsa:hw:CARD=0,DEV=3"), Some(("0", 3)));
        assert_eq!(numbers("alsa:plughw:CARD=C920,DEV=0"), Some(("C920", 0)));
        assert_eq!(numbers("alsa:front:CARD=0,DEV=0"), None);
    }
}
