const sampleRate = 8000;
/** Chromium shows no media controls for audio of a few seconds only */
const seconds = 10;
const headerLength = 44;

/** A WAV of silence, 8 bit mono, where the middle value 128 is no sound */
export const silentWav = () => {
  const length = sampleRate * seconds;
  const bytes = new Uint8Array(headerLength + length).fill(128, headerLength);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => bytes.set(new TextEncoder().encode(value), offset);

  text(0, 'RIFF');
  view.setUint32(4, headerLength - 8 + length, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // channels
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true); // bytes per second
  view.setUint16(32, 1, true); // bytes per frame
  view.setUint16(34, 8, true); // bits per sample
  text(36, 'data');
  view.setUint32(40, length, true);
  return new Blob([bytes], { type: 'audio/wav' });
};
