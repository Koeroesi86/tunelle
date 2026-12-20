import { isRunUpCodec } from '../utils/is-supported';
import { spawn, type ChildProcess } from 'child_process';
import { EventEmitter } from 'events';
import { logError } from '../utils/log-error';
import { decodeLimitMs, decodeStallMs, idleStopMs, restAfterMs, runUpSeconds, type Reach } from './decode-policy';
import { type Decoder } from './ffmpeg-program';
import { decodersFor } from './decoders-for-codec';
import { noteFailure, noteFallback } from './decode-fallback';
import { inputSafety } from '../services/ffmpeg/ffmpeg-safety';
import { launch } from '../services/ffmpeg/host-launch';
import { wavDataSize, type WavLayout } from './wav-header';

export const rawFormats: Record<string, { format: string; bytesPerSample: number; float?: boolean }> = {
  pcm_s24le: { format: 's24le', bytesPerSample: 3 },
  pcm_s32le: { format: 's32le', bytesPerSample: 4 },
  pcm_f32le: { format: 'f32le', bytesPerSample: 4, float: true },
};

export interface Decoding {
  source: string;
  /** The codec, for the records of the settings */
  codec: string | null;
  /** The decoder whose ffprobe gave the layout */
  probedBy: Decoder['kind'];
  encoder: string[];
  layout: WavLayout;
}

/** Where a read is: the next byte of samples that it needs */
export interface Cursor {
  position: number;
}

interface Listeners {
  /** ffmpeg failed, or gave another number of samples than the file said; `short` when some of those that it said are missing */
  onFailure: (short: boolean) => void;
  /** The window takes no new reads any more */
  onClose: () => void;
}

export type DecodeWindow = ReturnType<typeof openDecodeWindow>;

/** The decoded bytes around the reads that use it, from the frame of `position`, and the ffmpeg that adds to them. See docs/app/decoder-windowed.md */
export const openDecodeWindow = ({ source, codec, probedBy, encoder, layout }: Decoding, position: number, reach: Reach, { onFailure, onClose }: Listeners) => {
  const frameSize = layout.channels * layout.bytesPerSample;
  const total = wavDataSize(layout);
  const from = position - (position % frameSize);
  const chunks: Buffer[] = [];
  /** The bytes of samples that are held, from `start` up to `end` */
  let start = from;
  let end = from;
  /** Where the read that left last was */
  let left = position;
  /** `resting` has no ffmpeg: it holds its bytes, and decodes on when a read comes near their end */
  let state: 'running' | 'resting' | 'done' | 'failed' | 'dropped' = 'running';
  let idle: ReturnType<typeof setTimeout> | undefined;
  /** The ffmpeg that fills the window; one that was stopped is not it any more, and what it still gives is not taken */
  let ffmpeg: ChildProcess | undefined;
  let runs = 0;
  /** The decoders in the order they are tried, and the one that fills the window now: each is tried once */
  let available: Decoder[] | undefined;
  let attempt = 0;
  /** Whether a read took bytes from the window: what it took came from one binary, and no other may give the rest */
  let served = false;
  const cursors = new Set<Cursor>();
  const events = new EventEmitter();
  events.setMaxListeners(0);

  /** The read that is furthest behind decides what is held; with none open, the one that left last */
  const anchor = () => (cursors.size > 0 ? Math.min(...[...cursors].map((cursor) => cursor.position)) : left);

  const trim = () => {
    const keepFrom = anchor() - reach.behind;
    while (chunks.length > 0 && start + chunks[0].length <= keepFrom) {
      start += chunks[0].length;
      chunks.shift();
    }
  };

  const moved = () => {
    trim();
    events.emit('moved');
  };

  const finish = (next: 'done' | 'failed') => {
    state = next;
    events.emit('progress');
    if (next === 'failed') onClose();
  };

  const stop = () => {
    const stopped = ffmpeg;
    ffmpeg = undefined;
    stopped?.kill();
  };

  const rest = () => {
    state = 'resting';
    stop();
    events.emit('moved');
  };

  const drop = () => {
    if (state === 'dropped') return;
    state = 'dropped';
    clearTimeout(idle);
    chunks.length = 0;
    stop();
    events.emit('moved');
    events.emit('progress');
    onClose();
  };

  /** ffmpeg waits on its full pipe while nothing is taken from it, and is stopped when that lasts */
  const holdBack = async (child: ChildProcess) => {
    while (ffmpeg === child && end < total && end >= anchor() + reach.ahead) {
      const resting = setTimeout(rest, restAfterMs);
      await new Promise<void>((resolve) => events.once('moved', () => resolve()));
      clearTimeout(resting);
    }
  };

  /** Whether ffmpeg gave more bytes than the file has */
  let excess = false;
  /** The bytes of the run-up that the running ffmpeg still gives before the first byte that is wanted */
  let runUp = 0;

  const take = async (child: ChildProcess, chunk: Buffer) => {
    if (ffmpeg !== child || excess || chunk.length === 0) return;
    const fitting = chunk.subarray(0, total - end);
    chunks.push(fitting);
    end += fitting.length;
    trim();
    events.emit('progress');
    excess = fitting.length < chunk.length;
    if (excess) return void child.kill();
    await holdBack(child);
  };

  /** The decoders of the codec, the one of the ffprobe first, so the frame count and the samples come from one pair */
  const inOrder = async () => (await decodersFor(codec, source)).sort((a, b) => Number(b.kind === probedBy) - Number(a.kind === probedBy));

  /** Runs ffmpeg from the frame of the first byte that is not held, and takes what it gives from that byte on */
  const decode = async () => {
    const run = runs;
    const raw = rawFormats[encoder[encoder.length - 1]];
    let held = end % frameSize;
    const first = end - held;
    // the time of a frame: exact for every progressive codec, see docs/app/decoder-windowed.md
    // a lossy codec starts a little before, as its first frames after a seek are not the samples of the whole decode
    const runUpFrames = isRunUpCodec(codec) ? Math.min(Math.round(layout.sampleRate * runUpSeconds), first / frameSize) : 0;
    const seek = first > 0 ? ['-ss', ((first / frameSize - runUpFrames) / layout.sampleRate).toFixed(9)] : [];
    runUp = runUpFrames * frameSize;
    available ??= await inOrder();
    // a window that was dropped or stopped while it waited has no ffmpeg to start, and one that started again is run by that start
    if (run !== runs || state !== 'running') return;
    const decoder = available[attempt];
    const child = spawn(
      ...launch(
        decoder.ffmpeg,
        [
          '-nostdin',
          '-v',
          'error',
          '-fflags',
          '+bitexact',
          ...inputSafety(),
          ...seek,
          '-i',
          source,
          '-map',
          '0:a:0',
          '-map_metadata',
          '-1',
          ...encoder,
          '-f',
          raw.format,
          'pipe:1',
        ],
        decoder.host
      ),
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
    );
    ffmpeg = child;
    const errors: Buffer[] = [];
    child.stderr.on('data', (chunk: Buffer) => errors.push(chunk));
    const closed = new Promise<number | null>((resolve) => {
      child.on('error', (error) => {
        logError(error);
        resolve(-1);
      });
      child.on('close', resolve);
    });
    // a binary that gives nothing for the time limit counts as failed, sooner once it has begun; the time that a full window waits is not counted
    let waitMs = decodeLimitMs(layout.frames / layout.sampleRate);
    let timedOut = false;
    let limit: ReturnType<typeof setTimeout> | undefined;
    const watch = () => {
      clearTimeout(limit);
      limit = setTimeout(() => {
        timedOut = true;
        child.kill();
      }, waitMs);
    };
    watch();
    for await (const chunk of child.stdout) {
      clearTimeout(limit);
      waitMs = decodeStallMs;
      // the run-up before the frame that was asked for is not kept
      const dropped = Math.min(runUp, chunk.length);
      runUp -= dropped;
      const wanted: Buffer = chunk.subarray(dropped);
      const fresh: Buffer = wanted.subarray(held);
      held -= wanted.length - fresh.length;
      await take(child, fresh);
      watch();
    }
    const code = await closed;
    clearTimeout(limit);
    if (ffmpeg !== child) return;
    const mismatch = excess || (code === 0 && end !== total);
    const exit = timedOut ? `no bytes for ${waitMs / 1000} s` : `exit ${code}: ${Buffer.concat(errors).toString().trim()}`;
    const error = mismatch ? `another number of bytes than the ${total} that the file said` : exit;
    // an exit with an error after the last byte took nothing away, and the whole decode would fail on it
    if (!mismatch && end === total) return finish('done');
    // the next decoder starts again from the first byte of the window, so no response joins the output of two binaries; more bytes than the file said are no reason to ask another. See docs/app/custom-ffmpeg.md
    if (!excess && !served && attempt < available.length - 1) {
      noteFallback({ codec, track: source }, decoder, error);
      attempt += 1;
      chunks.length = 0;
      start = from;
      end = from;
      return decode();
    }
    noteFailure({ codec, track: source }, available, error);
    onFailure(end < total);
    finish('failed');
  };

  const startDecode = () => {
    const run = ++runs;
    state = 'running';
    void decode().catch((error) => {
      // a run that was stopped has nothing more to say
      if (run !== runs || state !== 'running') return;
      logError(error);
      stop();
      // like a failed decode: the track goes to the whole decode, and the next read does not open a window that fails the same way
      onFailure(end < total);
      finish('failed');
    });
  };

  const refill = (cursor: Cursor) => {
    if (state === 'resting' && end - cursor.position < reach.ahead / 2) startDecode();
  };

  startDecode();

  const waitForProgress = (signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const proceed = () => {
        events.off('progress', proceed);
        signal.removeEventListener('abort', proceed);
        resolve();
      };
      events.once('progress', proceed);
      signal.addEventListener('abort', proceed, { once: true });
    });

  /** A copy of the held bytes from `at`, at most `length` of them */
  const copyAt = (at: number, length: number) => {
    let after = start;
    const holding = chunks.find((chunk) => {
      after += chunk.length;
      return at < after;
    });
    const skip = (holding?.length ?? 0) - (after - at);
    return holding && Buffer.from(holding.subarray(skip, skip + length));
  };

  return {
    isIdle: () => cursors.size === 0,
    isDropped: () => state === 'dropped',
    /** Whether a new read from `at` can use this window without another one losing what it needs */
    accepts: (at: number) =>
      state !== 'failed' &&
      state !== 'dropped' &&
      at >= start &&
      at < anchor() + reach.ahead &&
      [...cursors].every((cursor) => cursor.position < at + reach.ahead),
    /** Whether a read that has joined can go on here: one that runs a window ahead of another leaves */
    keeps: (cursor: Cursor) => state !== 'dropped' && [...cursors].every((other) => cursor.position < other.position + reach.ahead || other === cursor),
    join: (cursor: Cursor) => {
      clearTimeout(idle);
      cursors.add(cursor);
    },
    leave: (cursor: Cursor) => {
      if (!cursors.delete(cursor) || state === 'dropped') return;
      left = cursor.position;
      if (cursors.size === 0) idle = setTimeout(drop, idleStopMs);
      moved();
    },
    /** The next bytes for the cursor, which moves past them; undefined when the signal aborts, the window is dropped or the decode ended without them */
    read: async (cursor: Cursor, length: number, signal: AbortSignal) => {
      refill(cursor);
      while (state === 'running' && cursor.position >= end && !signal.aborted) await waitForProgress(signal);
      if (signal.aborted || state === 'dropped' || cursor.position >= end) return undefined;
      const bytes = copyAt(cursor.position, length);
      cursor.position += bytes?.length ?? 0;
      served ||= bytes !== undefined;
      moved();
      return bytes;
    },
    drop,
  };
};
