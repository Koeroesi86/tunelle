import { logError } from '../utils/log-error';
import { recordFfmpegEvent } from '../services/ffmpeg/ffmpeg-state';
import { type Decoder } from './ffmpeg-program';
import { decodersFor } from './decoders-for-codec';

/** What a decode names for the records of the settings: the codec and the file, or the radio station */
export interface DecodeSubject {
  codec: string | null;
  track: string;
}

/** The next decoder is tried when the one before failed; a failure of the bundled one only counts as a failure of a codec when a binary of the user is set. See docs/app/custom-ffmpeg.md */
export const noteFallback = ({ codec, track }: DecodeSubject, failed: Decoder, error: string) => {
  logError(new Error(`The ${failed.kind} ffmpeg failed on ${track}: ${error}`));
  if (failed.kind === 'custom') recordFfmpegEvent('fallback', codec ?? 'unknown', track, error);
};

export const noteFailure = ({ codec, track }: DecodeSubject, tried: Decoder[], error: string) => {
  logError(new Error(`ffmpeg failed on ${track}: ${error}`));
  if (tried.some(({ kind }) => kind === 'custom')) recordFfmpegEvent('failed', codec ?? 'unknown', track, error);
};

const tryEach = async (
  subject: DecodeSubject,
  all: Decoder[],
  untried: Decoder[],
  attempt: (decoder: Decoder) => Promise<string | undefined>,
  cancelled: () => boolean
): Promise<boolean> => {
  // the probes before the first attempt take time, in which the request can end: no ffmpeg starts for it
  if (cancelled()) return false;
  const [decoder, ...rest] = untried;
  const error = await attempt(decoder);
  if (error === undefined) return true;
  if (cancelled()) return false;
  if (rest.length === 0) noteFailure(subject, all, error);
  if (rest.length === 0) return false;
  noteFallback(subject, decoder, error);
  return tryEach(subject, all, rest, attempt, cancelled);
};

/**
 * Runs the attempt with each decoder once, in order, until one succeeds. A cancelled request starts no further attempt.
 * `attempt` gives undefined when it worked and the error text when it did not.
 */
export const decodeWithFallback = async (subject: DecodeSubject, attempt: (decoder: Decoder) => Promise<string | undefined>, cancelled: () => boolean) => {
  const available = await decodersFor(subject.codec, subject.track);
  return tryEach(subject, available, available, attempt, cancelled);
};
