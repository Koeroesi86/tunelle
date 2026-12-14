/** An output device the listener picked: the id can change (a replugged USB device), so the name is kept to find it again */
export interface OutputDevice {
  id: string;
  label: string;
}

/** The id of the system default output, which is what the audio context uses without a choice */
const defaultOutputId = '';

export const restoreOutputDevice = (value: unknown): OutputDevice | undefined => {
  if (typeof value !== 'object' || value === null || !('id' in value) || !('label' in value)) return undefined;

  const { id, label } = value;
  return typeof id === 'string' && typeof label === 'string' && id !== defaultOutputId ? { id, label } : undefined;
};

/** A device that only the native engine lists, and holds for itself: see docs/app/native-engine-device.md */
export const isExclusive = (id: string) => id.startsWith('alsa:hw:') || id.startsWith('exclusive:');

/**
 * The id to play on: the saved device by its id, else by its name; a device that is not there gives the default.
 * An exclusive device and a shared one can carry the same name, so the name never crosses from one kind to the other.
 */
export const resolveOutputId = (saved: OutputDevice | undefined, devices: OutputDevice[]) =>
  [
    devices.find(({ id }) => id === saved?.id),
    devices.find(({ id, label }) => label !== '' && label === saved?.label && isExclusive(id) === isExclusive(saved.id)),
  ].find(Boolean)?.id ?? defaultOutputId;
