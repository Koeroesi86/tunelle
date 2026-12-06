import { describe, expect, it } from 'vitest';
import { unusualNames } from '@shared/test-unusual-names';
import type { Track } from '@shared/types/library';
import { toRemoteTrack } from '../domain/remote-track';
import { isPreloadable, loadAddressOf, renewAddress, sourceOf } from './track-source';

const track = (path: string) => ({ path }) as Track;
const remote = toRemoteTrack({ state: 'playing', title: 'A&B', position: 0, at: 0 });

describe('track source', () => {
  it('plays a file through its path and a station through the radio, and gives an address of the web to the protocol too', () => {
    expect(sourceOf(track('/music/a b.flac'))).toBe('tunelle://app/track?path=%2Fmusic%2Fa%20b.flac');
    expect(sourceOf(track('radio:abc'))).toBe('tunelle://app/radio/abc');
    expect(sourceOf(track('http://example.com/s'))).toBe('tunelle://app/track?path=http%3A%2F%2Fexample.com%2Fs');
  });

  it.each(unusualNames)('keeps the whole path of a file with $kind in its address', ({ name }) => {
    const path = `/music/${name}/${name}.flac`;

    expect(new URL(sourceOf(track(path))).searchParams.get('path')).toBe(path);
  });

  it('plays the track of the host through the relay with its key', () => {
    expect(sourceOf(remote)).toBe(`tunelle://app/remote/audio?t=${remote.path.slice('remote://'.length)}`);
  });

  it('gives each connection of a station an address of its own, and a file the same one', () => {
    const first = loadAddressOf(track('radio:abc'));

    expect(first).toContain('tunelle://app/radio/abc?connection=');
    expect(loadAddressOf(track('radio:abc'))).not.toBe(first);
    expect(loadAddressOf(track('/music/a.flac'))).toBe(sourceOf(track('/music/a.flac')));
  });

  it('gives a file whose address was renewed another one each time, with the same path, and leaves the other files', () => {
    const cut = track('/music/cut.flac');
    const first = sourceOf(cut);

    renewAddress(cut.path);
    const second = sourceOf(cut);
    renewAddress(cut.path);

    expect(new Set([first, second, sourceOf(cut)]).size).toBe(3);
    expect(new URL(sourceOf(cut)).searchParams.get('path')).toBe(cut.path);
    expect(sourceOf(track('/music/whole.flac'))).toBe('tunelle://app/track?path=%2Fmusic%2Fwhole.flac');
  });

  it('gives a track of a server another address when it was renewed', () => {
    const song = track('subsonic:7b0f3a52-6f1e-4c3b-9a0d-2f4f5c1e8a11:song-2');
    const first = sourceOf(song);
    renewAddress(song.path);

    expect(sourceOf(song)).not.toBe(first);
    expect(new URL(sourceOf(song)).searchParams.get('path')).toBe(song.path);
  });

  it.each([
    ['a file', track('/music/a.flac'), true],
    ['a track of a server', track('subsonic:7b0f3a52-6f1e-4c3b-9a0d-2f4f5c1e8a11:song-1'), true],
    ['a station', track('radio:abc'), false],
    ['the track of a remote host', remote, false],
    ['nothing', null, false],
  ])('can load before its turn, or not: %s', (_, song, expected) => {
    expect(isPreloadable(song)).toBe(expected);
  });
});
