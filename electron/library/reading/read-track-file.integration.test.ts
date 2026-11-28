// Needs the real file system: the longest file name and the characters of a name that each system accepts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { parseFile } from 'music-metadata';
import { readTrackFile } from './read-track-file';

vi.mock('music-metadata', () => ({ parseFile: vi.fn() }));

describe('readTrackFile covers on disk', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tunelle-cover-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it.each([
    ['a long ASCII name', 'a'.repeat(230)],
    ['a long name of characters of three bytes', '東'.repeat(120)],
    ['the characters that Windows refuses', 'What\'s Going On? <1> "2" | *3: a/b\\c'],
  ])('writes the cover of an album with %s, with room for its smaller copy', async (_, album) => {
    const picture = [{ format: 'image/jpeg', data: Buffer.from('cover') }];
    vi.mocked(parseFile).mockResolvedValue({ common: { album, picture }, format: { codec: 'FLAC' }, native: {} } as never);

    const track = await readTrackFile(path.join(root, 'a.flac'), root);
    const file = path.join(root, 'albumart', `${track.picture}`);
    // the longest name made from it, see resolveAlbumArt
    fs.writeFileSync(`${file.replace(/\.jpg$/, '')}-optimized.png.part`, 'copy');

    expect(fs.readFileSync(file, 'utf8')).toBe('cover');
  });
});
