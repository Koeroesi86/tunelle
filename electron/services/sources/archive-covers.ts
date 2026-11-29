import { createHash, randomUUID } from 'crypto';
import { open, readdir, rename, rm, stat, writeFile } from 'fs/promises';
import type { FileHandle } from 'fs/promises';
import { join } from 'path';
import { cacheFolder, makeCacheFolder } from '../../protocols/cache-folder';
import { logError } from '../../utils/log-error';

// the covers of the Internet Archive on disk. See docs/app/internet-archive.md

const expiresAfter = 30 * 24 * 60 * 60_000;
const maxBytes = 100 * 1024 ** 2;
/** A cover that is not there as a whole after this long fails */
const downloadTimeout = 30_000;

interface Cover {
  status: number;
  type: string;
  body?: Uint8Array<ArrayBuffer>;
}

interface Download {
  done: Promise<Cover>;
  waiters: number;
  abort: AbortController;
}

/** A cover is fresh for a time after its download, which the modification time of its file tells */
const isExpired = (writtenAt: number) => writtenAt <= Date.now() - expiresAfter;

const fileOf = (folder: string, url: URL) => join(folder, `${createHash('sha256').update(url.href).digest('hex').slice(0, 32)}.cover`);

const readOpen = async (handle: FileHandle): Promise<Cover | undefined> => {
  const { mtime } = await handle.stat();
  if (isExpired(mtime.getTime())) return undefined;

  const content = await handle.readFile();
  // the access time orders the covers by their last use
  await handle.utimes(new Date(), mtime);
  const end = content.indexOf('\n');
  return { status: 200, type: content.toString('utf8', 0, end), body: new Uint8Array(content.subarray(end + 1)) };
};

/** The cover of a file, which has its type on the first line and then the picture; none for a file that expired */
const readKept = async (file: string) => {
  // one handle, so a file that is replaced meanwhile is not read with the times of the old one; Windows sets times only with `r+`
  const handle = await open(file, 'r+');
  return readOpen(handle).finally(() => handle.close());
};

/** Written to a part file first, so a file that is half written is never served */
const keep = async (file: string, { type, body = new Uint8Array() }: Cover) => {
  const part = `${file}.${randomUUID()}.part`;
  await writeFile(part, Buffer.concat([Buffer.from(`${type}\n`), body]))
    .then(() => rename(part, file))
    .catch((error: unknown) => rm(part, { force: true }).then(() => Promise.reject(error)));
};

const prune = async () => {
  const folder = await makeCacheFolder('archive-covers');
  const names = (await readdir(folder)).filter((name) => name.endsWith('.cover'));
  const files = await Promise.all(names.map((name) => stat(join(folder, name)).then((stats) => ({ path: join(folder, name), stats }))));
  const isOld = ({ stats }: (typeof files)[number]) => isExpired(stats.mtime.getTime());
  let total = 0;
  // from the one that was used last: all that come after the limit is reached go
  const excess = files
    .filter((file) => !isOld(file))
    .sort((a, b) => b.stats.atime.getTime() - a.stats.atime.getTime())
    .filter(({ stats }) => (total += stats.size) > maxBytes);
  await Promise.all([...files.filter(isOld), ...excess].map(({ path }) => rm(path, { force: true })));
};

let lastPrune: Promise<unknown> = Promise.resolve();
let nextPrune: Promise<unknown> | undefined;

/** Removes the covers that expired, and those used the longest ago past the limit. One removal runs at a time, and all who ask meanwhile share the next one */
export const pruneCovers = () => {
  nextPrune ??= lastPrune.then(() => {
    nextPrune = undefined;
    lastPrune = prune().catch(logError);
    return lastPrune;
  });
  return nextPrune;
};

/** The covers by their address: from the folder while they are fresh, and else asked for once for all the requests that want one meanwhile */
export const createCoverCache = (ask: (url: URL, signal: AbortSignal) => Promise<Response>) => {
  const downloads = new Map<string, Download>();

  const download = async (url: URL, signal: AbortSignal): Promise<Cover> => {
    const response = await ask(url, signal);
    if (!response.ok) {
      await response.body?.cancel();
      return { status: response.status, type: '' };
    }

    return { status: 200, type: response.headers.get('content-type') ?? '', body: new Uint8Array(await response.arrayBuffer()) };
  };

  const load = async (url: URL, signal: AbortSignal) => {
    // without a folder of this user the cover is asked for and not kept
    const folder = await makeCacheFolder('archive-covers').catch(logError);
    const file = fileOf(folder || cacheFolder('archive-covers'), url);
    const kept = folder ? await readKept(file).catch(() => undefined) : undefined;
    if (kept) return kept;

    const cover = await download(url, signal);
    if (folder && cover.body)
      await keep(file, cover)
        .then(() => void pruneCovers())
        .catch(logError);
    return cover;
  };

  /** Only its own entry: after a cancel the address may already belong to a new download */
  const forget = (key: string, abort: AbortController) => {
    if (downloads.get(key)?.abort === abort) downloads.delete(key);
  };

  const start = (url: URL): Download => {
    const abort = new AbortController();
    const deadline = setTimeout(() => abort.abort(), downloadTimeout);
    const done = load(url, abort.signal).finally(() => {
      clearTimeout(deadline);
      forget(url.href, abort);
    });
    return { abort, waiters: 0, done };
  };

  return async (url: URL, signal: AbortSignal) => {
    signal.throwIfAborted();
    const shared = downloads.get(url.href) ?? start(url);
    downloads.set(url.href, shared);
    shared.waiters += 1;
    // the download ends when nobody wants it any more
    const leave = () => {
      shared.waiters -= 1;
      if (shared.waiters > 0) return;
      forget(url.href, shared.abort);
      shared.abort.abort();
    };
    signal.addEventListener('abort', leave, { once: true });
    const { status, type, body } = await shared.done.finally(() => signal.removeEventListener('abort', leave));

    return new Response(body, { status, headers: body ? { 'Content-Type': type, 'Content-Length': String(body.length) } : {} });
  };
};
