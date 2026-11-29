import { describe, expect, it } from 'vitest';
import { isGone } from './gone-items';

describe('isGone', () => {
  it.each(['archive:gd77', 'archive:gd77:disc 1/01:intro.flac'])('knows %s as a part of a gone item', (path) => {
    expect(isGone(['gd77'], path)).toBe(true);
  });

  it.each(['archive:gd771:a.flac', '/music/gd77.flac', 'radio:gd77', 'subsonic:5f6a1c1e-7d1c-4c3e-9d3b-2f7a7f0a1b11:gd77'])('takes %s as there', (path) => {
    expect(isGone(['gd77'], path)).toBe(false);
  });
});
