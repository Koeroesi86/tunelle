import { spawn, type ChildProcess } from 'child_process';
import { createHash, randomUUID } from 'crypto';
import { readdir, rename, rm, stat, utimes } from 'fs/promises';
import { join } from 'path';
import { isDecodedCodec, isMixedCodec } from '../utils/is-supported';
import { logError } from '../utils/log-error';
import { cacheFolder, makeCacheFolder } from './cache-folder';
import { cacheLimit, decodeLimitMs } from './decode-policy';
import { decoderIdentity, type Decoder } from './ffmpeg-program';
import { decodersFor } from './decoders-for-codec';
import { decodeWithFallback } from './decode-fallback';
import { inputSafety } from '../services/ffmpeg/ffmpeg-safety';
import { launch } from '../services/ffmpeg/host-launch';
import { isHeld } from './held-files';
import { toEncoder, type Format } from './pcm-encoder';
import { probeFormat } from './probe-audio';

// See docs/app/decoder-cache.md for the cache, the sharing of a decode and what is spared by the eviction
const maxDecodes = 2;
const keptRecent = 3;

interface Job {
  done: Promise<string | undefined>;
  waiters: number;
  /** The waiting requests of the player, without the ones of the loudness measurement */
  players: number;
  /** The arrival of the oldest request of the player that waits, lower is earlier */
  asked: number;
  cancelled: boolean;
  /** How long one decoder may take before it counts as failed */
  limitMs: number;
  child?: ChildProcess;
}

export interface PlayableTrack extends Format {
  path: string;
  /** In seconds, for the time limit of the decode */
  duration?: number | null;
}

const jobs = new Map<string, Job>();
const queue: { job: Job; start: () => void }[] = [];
let running = 0;
let asks = 0;
let recent: string[] = [];

const takeSlot = (job: Job) => {
  if (running >= maxDecodes) return new Promise<void>((start) => queue.push({ job, start }));
  running += 1;
  return Promise.resolve();
};

const place = ({ players, asked }: Job) => (players > 0 ? asked : Number.MAX_SAFE_INTEGER);

/** The player goes before the measurement, its oldest request first: the track that plays is asked for before the next one. The others keep their order */
const freeSlot = () => {
  const [next] = [...queue].sort((a, b) => place(a.job) - place(b.job));
  if (!next) {
    running -= 1;
    return;
  }
  queue.splice(queue.indexOf(next), 1);
  next.start();
};

/** One attempt with one decoder: undefined when it worked, else what went wrong */
const runDecoder = (job: Job, decoder: Decoder, source: string, encoder: string[], output: string) =>
  new Promise<string | undefined>((resolve) => {
    const child = spawn(
      ...launch(
        decoder.ffmpeg,
        // `-rf64 auto`: a WAV over 4 GiB gets 64 bit sizes
        [
          '-nostdin',
          '-v',
          'error',
          '-fflags',
          '+bitexact',
          ...inputSafety(),
          '-i',
          source,
          '-map',
          '0:a:0',
          '-map_metadata',
          '-1',
          ...encoder,
          '-rf64',
          'auto',
          '-f',
          'wav',
          '-y',
          output,
        ],
        decoder.host
      ),
      { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true }
    );
    const errors: Buffer[] = [];
    job.child = child;
    // a binary that hangs counts as failed, so the next decoder takes the track
    let timedOut = false;
    const limit = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, job.limitMs);
    child.stderr.on('data', (chunk: Buffer) => errors.push(chunk));
    child.on('error', (error) => {
      clearTimeout(limit);
      resolve(error.message);
    });
    child.on('close', (code) => {
      clearTimeout(limit);
      if (timedOut) return resolve(`no end after ${job.limitMs / 1000} s`);
      resolve(code === 0 ? undefined : `exit ${code}: ${Buffer.concat(errors).toString().trim()}`);
    });
  });

/** Removes the oldest files of the cache until it fits, but not the files being written, being read, or served to the player last */
export const evict = async () => {
  const folder = cacheFolder('whole-decodes');
  const files = (
    await Promise.all(
      (await readdir(folder)).map((name) =>
        stat(join(folder, name)).then(
          ({ size, mtimeMs }) => ({ name, size, mtimeMs }),
          () => undefined
        )
      )
    )
  ).filter((file) => file !== undefined);
  // the copy and every part file of a key start with it
  const live = new Set([...jobs.keys(), ...recent]);
  const idle = files.filter(({ name }) => !live.has(name.split('.')[0]) && !isHeld(join(folder, name))).sort((a, b) => a.mtimeMs - b.mtimeMs);
  const total = files.reduce((sum, { size }) => sum + size, 0);

  await Promise.all(
    idle
      .filter((_, index) => total - idle.slice(0, index).reduce((sum, { size }) => sum + size, 0) > cacheLimit)
      .map(({ name }) => rm(join(folder, name), { force: true }))
  );
};

const writeDecoded = async (job: Job, source: string, format: Format, encoder: string[], target: string) => {
  await makeCacheFolder('whole-decodes');
  // before the decode too: the files of an earlier run take room until then
  await evict().catch(logError);
  if (job.cancelled) return undefined;
  // each job writes under its own name and renames at the end: a file of the cache is whole, and a cancelled job can not touch its retry
  const output = `${target}.${randomUUID()}.part`;
  const decoded = await decodeWithFallback(
    { codec: format.codec, track: source },
    (decoder) => runDecoder(job, decoder, source, encoder, output),
    () => job.cancelled
  );
  if (!decoded || job.cancelled) {
    await rm(output, { force: true });
    return undefined;
  }
  await rename(output, target);
  await evict().catch(logError);
  return target;
};

const produce = async (job: Job, source: string, format: Format, encoder: string[], target: string) => {
  await takeSlot(job);
  return writeDecoded(job, source, format, encoder, target).finally(freeSlot);
};

const startJob = (key: string, source: string, format: Format, encoder: string[], target: string, limitMs: number) => {
  const job: Job = { done: Promise.resolve(undefined), waiters: 0, players: 0, asked: 0, cancelled: false, limitMs };
  job.done = produce(job, source, format, encoder, target)
    .catch((error) => {
      logError(error);
      return undefined;
    })
    .finally(() => {
      if (jobs.get(key) === job) jobs.delete(key);
    });
  jobs.set(key, job);
  return job;
};

const cancel = (key: string, job: Job) => {
  job.cancelled = true;
  job.child?.kill();
  if (jobs.get(key) === job) jobs.delete(key);
};

/** The decode stops when no request waits for it any more */
const leave = (key: string, job: Job, measured: boolean) => {
  job.waiters -= 1;
  if (!measured) job.players -= 1;
  if (job.waiters === 0) cancel(key, job);
};

/** Ends the running and the waiting decodes as the app quits: an ffmpeg that writes a file would go on without the app */
export const stopDecodes = () => jobs.forEach((job, key) => cancel(key, job));

/** What ffprobe said of each file that was asked about, so the ranges of a track do not ask again */
const maxProbed = 500;
const probedFiles = new Map<string, Awaited<ReturnType<typeof probeFormat>>>();

/** Only the file tells whether 32 bit samples are floats, and how deep ALAC in CAF is for a track that was stored before the scan read it */
const needsProbe = ({ codec, bitDepth }: Format) => (isMixedCodec(codec) && (bitDepth ?? 0) >= 32) || (codec === 'ALAC' && bitDepth === null);

const askFile = async (source: string, version: string, format: Format) => {
  if (!needsProbe(format)) return undefined;
  const found = probedFiles.get(version) ?? (await probeFormat(source, format.codec));
  if (found) probedFiles.set(version, found);
  // the oldest answer goes first: the map would grow with every file that is played
  if (probedFiles.size > maxProbed) probedFiles.delete(probedFiles.keys().next().value ?? '');
  return found;
};

/** What names the decoded copy of a source in the cache */
export const prepareDecode = async (
  source: string,
  format: Format
): Promise<{ key: string; encoder: string[]; volume: number; target: string } | undefined> => {
  const stats = await stat(source).catch(() => undefined);
  if (!stats?.isFile()) return undefined;

  // a copy that another binary made is not the copy of this one, and neither is what its ffprobe said
  const [first] = await decodersFor(format.codec, source);
  const version = `${source}\0${stats.size}\0${stats.mtimeMs}\0${await decoderIdentity(first)}`;
  const file = await askFile(source, version, format);
  const encoder = toEncoder({ ...format, bitDepth: format.bitDepth ?? file?.bitDepth ?? null }, file?.float);
  const key = createHash('sha256')
    .update(`${version}\0${encoder.join(' ')}`)
    .digest('hex')
    .slice(0, 32);
  return { key, encoder, volume: stats.dev, target: join(cacheFolder('whole-decodes'), `${key}.wav`) };
};

/** The decoded copy of the cache, with its time set to now so the eviction keeps it, undefined when there is none */
const cachedCopy = async (target: string) => {
  const found = await stat(target).then(
    () => true,
    () => false
  );
  if (found) await utimes(target, new Date(), new Date()).catch(() => undefined);
  return found ? target : undefined;
};

/** The copies of the last tracks that the player asked for stay: the one that plays, the next one and the previous one */
const markRecent = (key: string) => {
  recent = [key, ...recent.filter((kept) => kept !== key)].slice(0, keptRecent);
};

const arrivals = new WeakMap<AbortSignal, number>();

/** The place of a request in the order they came in, kept from the first call: a route takes it before it waits for anything */
export const arrivalOf = (signal: AbortSignal) => {
  const arrival = arrivals.get(signal) ?? ++asks;
  arrivals.set(signal, arrival);
  return arrival;
};

/** Decodes a track to a WAV file in the cache, once for all the requests that ask for it meanwhile, undefined when it fails or the request is gone */
export const decodeTrack = async (source: string, format: Format, signal: AbortSignal, measured = false, seconds?: number | null) => {
  const arrived = arrivalOf(signal);
  const prepared = signal.aborted ? undefined : await prepareDecode(source, format);
  if (!prepared) return undefined;

  // before the lookup: a file that another user put there is not served
  if (!(await makeCacheFolder('whole-decodes').catch(logError))) return undefined;

  const { key, encoder, target } = prepared;
  if (!measured) markRecent(key);
  const cached = await cachedCopy(target);
  // checked after the last await: a signal that has aborted never calls the listener, and the request would be counted forever
  if (cached || signal.aborted) return cached;

  const existing = jobs.get(key);
  const job = existing && !existing.cancelled ? existing : startJob(key, source, format, encoder, target, decodeLimitMs(seconds));
  const onAbort = () => leave(key, job, measured);
  job.waiters += 1;
  if (!measured) {
    job.asked = job.players > 0 ? Math.min(job.asked, arrived) : arrived;
    job.players += 1;
  }
  signal.addEventListener('abort', onAbort, { once: true });
  return job.done.finally(() => signal.removeEventListener('abort', onAbort));
};

/** The decoded copy of a track of the library: never the file itself, as Chromium decodes nothing of ours; undefined when the codec is not one that ffmpeg decodes or no decoder plays it. See docs/app/decoder-proxy.md */
export const playableFile = async ({ path, duration, ...format }: PlayableTrack, signal: AbortSignal, measured = false) =>
  isDecodedCodec(format.codec) ? decodeTrack(path, format, signal, measured, duration) : undefined;
