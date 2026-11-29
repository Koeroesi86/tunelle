// Needs the real files: the times of a file that expiry and the order of use are read from, and a rename over a part file
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cacheFolder, removeOldCache } from '../../protocols/cache-folder';
import { createCoverCache, pruneCovers } from './archive-covers';

const temp = vi.hoisted(() => ({ folder: '' }));
vi.mock('electron', () => ({ app: { getPath: () => temp.folder } }));
vi.mock('../../utils/log-error', () => ({ logError: vi.fn() }));

const day = 24 * 60 * 60_000;
const megabyte = 1024 ** 2;
const url = new URL('https://archive.org/services/img/gd77');
const ago = (days: number) => new Date(Date.now() - days * day);
const folder = () => cacheFolder('archive-covers');

/** A file of an earlier run, downloaded and used some days ago; sparse, so a large one takes no room */
const left = (name: string, { written = 1, used = written, size = 10 }: { written?: number; used?: number; size?: number }) => {
  const file = path.join(folder(), name);
  fs.writeFileSync(file, '');
  fs.truncateSync(file, size);
  fs.utimesSync(file, ago(used), ago(written));
};

describe('the folder of the covers', () => {
  beforeEach(() => {
    temp.folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tunelle-covers-test-'));
    fs.mkdirSync(folder(), { recursive: true });
  });
  afterEach(() => fs.rmSync(temp.folder, { recursive: true, force: true }));

  it('loses the expired covers of an earlier run, and those used the longest ago past 100 MB', async () => {
    left('expired.cover', { written: 31, used: 0 });
    left('recent.cover', { written: 29, used: 1, size: 60 * megabyte });
    left('unused.cover', { written: 2, used: 2, size: 60 * megabyte });
    left('small.cover', { written: 3, used: 0 });

    await pruneCovers();

    expect(fs.readdirSync(folder()).sort()).toEqual(['recent.cover', 'small.cover']);
  });

  it('serves a cover again from its file, whose download time stays', async () => {
    const ask = vi.fn(async () => new Response('picture', { headers: { 'content-type': 'image/png' } }));
    await createCoverCache(ask)(url, new AbortController().signal);
    const [name] = fs.readdirSync(folder());
    const file = path.join(folder(), name);
    fs.utimesSync(file, ago(5), ago(5));
    const written = fs.statSync(file).mtimeMs;

    const response = await createCoverCache(ask)(url, new AbortController().signal);

    expect(await response.text()).toBe('picture');
    expect(ask).toHaveBeenCalledTimes(1);
    // within a millisecond, as a time is set with the precision of a date
    expect(Math.abs(fs.statSync(file).mtimeMs - written)).toBeLessThan(1);
    expect(fs.statSync(file).atimeMs).toBeGreaterThan(ago(1).getTime());
  });

  it('never serves a part file, which a later start removes', async () => {
    const ask = vi.fn(async () => new Response('whole', { headers: { 'content-type': 'image/png' } }));
    await createCoverCache(ask)(url, new AbortController().signal);
    const [name] = fs.readdirSync(folder());
    fs.rmSync(path.join(folder(), name));
    left(`${name}.5f6a.part`, { written: 1 });

    const response = await createCoverCache(ask)(url, new AbortController().signal);

    expect(await response.text()).toBe('whole');
    expect(ask).toHaveBeenCalledTimes(2);
    await removeOldCache();
    expect(fs.readdirSync(folder())).toEqual([name]);
  });
});
