import { describe, expect, it } from 'vitest';
import { trackLabel } from './track-label';

describe('trackLabel', () => {
  it.each([
    ['its title', 'One', '/music/a.flac', 'One'],
    ['the name of its file without a title', '', '/music/a.flac', 'a.flac'],
    ['the name of its file on Windows', '', 'C:\\Music\\b.wav', 'b.wav'],
  ])('names a track by %s', (_, title, path, label) => {
    expect(trackLabel({ title, path })).toBe(label);
  });
});
