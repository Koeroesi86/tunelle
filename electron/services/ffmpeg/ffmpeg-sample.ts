/** A FLAC of 64 mono 16 bit samples at 8 kHz, made with the reference encoder (`flac -0`) from the ramp below. See docs/app/custom-ffmpeg.md */
export const sampleFlac = Buffer.from(
  'ZkxhQwAAACIEgASAAAAZAAAZAfQA8AAAAEBnuJyqDVqz4febXjV2+UHPhAAAKCAAAAByZWZlcmVuY2UgbGliRkxBQyAxLjUuMCAyMDI1MDIxMQAAAAD/+GQIAD9eFtzY3N/c9AA//////////rHc',
  'base64'
);

/** The samples of the FLAC, as a binary that decodes it right gives them as `s16le` */
export const sampleSamples = Buffer.from(
  Array.from({ length: 64 }, (_, index) => (index * index * 7 - 9000) % 32000).flatMap((value) => [value & 0xff, (value >> 8) & 0xff])
);
