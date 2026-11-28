import { describe, expect, it } from 'vitest';
import { unusualNames } from '@shared/test-unusual-names';
import type { Track } from '@shared/types/library';
import { toRemoteTrack } from '../domain/remote-track';
import { isFileTrack, loadAddressOf, renewAddress, sourceOf } from './track-source';

const track = (path: string) => ({ path }) as Track;
const remote = toRemoteTrack({ state: 'playing', title: 'A&B', position: 0, at: 0 });

describe('track source', () => {
  it('plays a file through its path, a station through the radio and a stream from its address', () => {
    expect(sourceOf(track('/music/a b.flac'))).toBe('tunelle://app/track?path=%2Fmusic%2Fa%20b.flac');
    expect(sourceOf(track('radio:abc'))).toBe('tunelle://app/radio/abc');
    expect(sourceOf(track('http://example.com/s'))).toBe('http://example.com/s');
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

  it('measures and preloads files only', () => {
    expect(isFileTrack(track('/music/a.flac'))).toBe(true);
    expect(isFileTrack(track('radio:abc'))).toBe(false);
    expect(isFileTrack(remote)).toBe(false);
    expect(isFileTrack(null)).toBe(false);
  });
});
