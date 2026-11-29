import { describe, expect, it } from 'vitest';
import { isArchivePath, isSourcePath } from './source-track';

describe('isSourcePath', () => {
  it('is true for the path of a track of a server and false for anything else', () => {
    expect(isSourcePath('subsonic:5f6a1c1e-7d1c-4c3e-9d3b-2f7a7f0a1b11:song-1')).toBe(true);
    expect(isSourcePath('radio:5f6a1c1e')).toBe(false);
    expect(isSourcePath('/music/a.flac')).toBe(false);
  });
});

describe('isArchivePath', () => {
  it('is true for a path of the Internet Archive and false for anything else', () => {
    expect(isArchivePath('archive:gd77')).toBe(true);
    expect(isArchivePath('subsonic:5f6a1c1e-7d1c-4c3e-9d3b-2f7a7f0a1b11:album-1')).toBe(false);
    expect(isArchivePath('/music/a')).toBe(false);
    expect(isArchivePath(undefined)).toBe(false);
  });
});
