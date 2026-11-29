import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@shared/types/library';
import { resolveUpNext } from './up-next';

const track = (path: string): Track => ({ path, artist: '', album: '', title: '', year: '', track: '', disk: '', genre: '', picture: null, duration: null });
const [a, b, c] = ['a', 'b', 'c'].map(track);
const state = (overrides: Partial<Parameters<typeof resolveUpNext>[0]> = {}) => ({
  nowPlaying: [a, b, c],
  currentSong: a,
  repeat: false,
  shuffle: false,
  played: [],
  upNext: null,
  goneItems: [],
  ...overrides,
});

describe('resolveUpNext', () => {
  afterEach(() => vi.restoreAllMocks());

  it('follows the queue', () => {
    expect(resolveUpNext(state({ currentSong: b }))).toEqual(c);
  });

  it('ends at the last track', () => {
    expect(resolveUpNext(state({ currentSong: c }))).toBeUndefined();
  });

  it('wraps to the first track with repeat', () => {
    expect(resolveUpNext(state({ currentSong: c, repeat: true }))).toEqual(a);
  });

  it('repeats a queue of one track', () => {
    expect(resolveUpNext(state({ nowPlaying: [a], repeat: true }))).toEqual(a);
  });

  it('starts with the first track when the current one is not in the queue', () => {
    expect(resolveUpNext(state({ currentSong: track('x') }))).toEqual(a);
  });

  describe('with shuffle', () => {
    it('does not pick the current track or one that was played', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0);

      expect(resolveUpNext(state({ shuffle: true, currentSong: b, played: [a] }))).toEqual(c);
    });

    it('keeps the track that was chosen while it is a valid pick', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0);

      expect(resolveUpNext(state({ shuffle: true, upNext: c }))).toEqual(c);
    });

    it('chooses again when the track that was chosen is the current one now', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0);

      expect(resolveUpNext(state({ shuffle: true, currentSong: b, upNext: b }))).toEqual(a);
    });

    it('ends when every track was played', () => {
      expect(resolveUpNext(state({ shuffle: true, currentSong: c, played: [a, b] }))).toBeUndefined();
    });

    it('starts over with repeat, whatever was played', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0);

      expect(resolveUpNext(state({ shuffle: true, repeat: true, currentSong: c, played: [a, b] }))).toEqual(a);
    });

    it('repeats a queue of one track', () => {
      expect(resolveUpNext(state({ shuffle: true, repeat: true, nowPlaying: [a] }))).toEqual(a);
    });
  });
});

describe('resolveUpNext with items that are gone', () => {
  const [there, gone, last] = ['archive:there:1.flac', 'archive:gone:1.flac', 'archive:there:2.flac'].map(track);
  const queue = { nowPlaying: [there, gone, last], currentSong: there, goneItems: ['gone'] };

  afterEach(() => vi.restoreAllMocks());

  it('passes over their tracks', () => {
    expect(resolveUpNext(state(queue))).toEqual(last);
  });

  it('wraps past them with repeat', () => {
    expect(resolveUpNext(state({ ...queue, nowPlaying: [gone, there, last], currentSong: last, repeat: true }))).toEqual(there);
  });

  it('ends when only they follow', () => {
    expect(resolveUpNext(state({ ...queue, nowPlaying: [there, gone] }))).toBeUndefined();
  });

  it('does not pick them with shuffle, also one that was chosen before', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);

    expect(resolveUpNext(state({ ...queue, shuffle: true, upNext: gone }))).toEqual(last);
  });

  it('does not repeat the current track once it is gone', () => {
    expect(resolveUpNext(state({ ...queue, nowPlaying: [gone], currentSong: gone, shuffle: true, repeat: true }))).toBeUndefined();
  });
});
