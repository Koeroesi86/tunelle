import { execFile } from 'child_process';
import { z } from 'zod';
import { logError } from '../utils/log-error';
import { type Decoder } from './ffmpeg-program';
import { decodersFor } from './decoders-for-codec';
import { inputSafety } from '../services/ffmpeg/ffmpeg-safety';
import { launch } from '../services/ffmpeg/host-launch';
import { noteFailure, noteFallback } from './decode-fallback';
import { toCodecName, toProbedFormat } from '../utils/codec-name';

const probeSchema = z.object({
  streams: z
    .array(
      z.object({
        codec_name: z.string(),
        sample_rate: z.string().regex(/^[1-9]\d*$/),
        channels: z.number().int().positive(),
        time_base: z.string(),
        duration_ts: z.number().optional(),
      })
    )
    .min(1),
  format: z.object({ format_name: z.string() }),
});

interface AudioLength {
  /** The decoder whose ffprobe gave the frames: its ffmpeg decodes them first */
  probedBy: Decoder['kind'];
  channels: number;
  sampleRate: number;
  frames: number;
}

const formatSchema = z.object({
  streams: z
    .array(
      z.object({
        codec_name: z.string(),
        sample_fmt: z.string().optional(),
        bits_per_sample: z.coerce.number().optional().catch(undefined),
        bits_per_raw_sample: z.coerce.number().optional().catch(undefined),
      })
    )
    .min(1),
  format: z.object({ format_name: z.string() }),
});

const trackSchema = z.object({
  streams: z.array(
    z.object({
      codec_name: z.string(),
      sample_rate: z.coerce.number(),
      bit_rate: z.coerce.number().optional().catch(undefined),
      bits_per_raw_sample: z.coerce.number().optional().catch(undefined),
    })
  ),
  format: z.object({
    duration: z.coerce.number().optional().catch(undefined),
    tags: z.record(z.string(), z.coerce.string()).optional().catch(undefined),
  }),
});

/** What one ffprobe says of the first audio stream, in the shape of the schema; undefined when it fails or says something else */
const probeWith = <Schema extends z.ZodType>(decoder: Decoder, source: string, entries: string, schema: Schema) =>
  new Promise<z.output<Schema> | undefined>((resolve) => {
    const [command, args] = launch(
      decoder.ffprobe,
      ['-v', 'error', ...inputSafety(), '-select_streams', 'a:0', '-show_entries', entries, '-of', 'json', source],
      decoder.host
    );
    execFile(command, args, { windowsHide: true, timeout: 20000 }, (error, stdout) => {
      if (error) logError(error);
      resolve(error ? undefined : schema.safeParse(safeJson(stdout)).data);
    });
  });

const probeEach = async <Schema extends z.ZodType>(
  source: string,
  all: Decoder[],
  untried: Decoder[],
  entries: string,
  schema: Schema
): Promise<{ answer: z.output<Schema>; kind: Decoder['kind'] } | undefined> => {
  const [decoder, ...rest] = untried;
  const found = await probeWith(decoder, source, entries, schema);
  if (found) return { answer: found, kind: decoder.kind };
  if (rest.length === 0) noteFailure({ codec: null, track: source }, all, 'ffprobe gave no answer');
  if (rest.length === 0) return undefined;
  noteFallback({ codec: null, track: source }, decoder, 'ffprobe gave no answer');
  return probeEach(source, all, rest, entries, schema);
};

/** The answer of the first ffprobe that gives one, of the decoders that play the codec. See docs/app/custom-ffmpeg.md */
const probe = async <Schema extends z.ZodType>(source: string, codec: string | null, entries: string, schema: Schema) => {
  const available = await decodersFor(codec, source);
  return probeEach(source, available, available, entries, schema);
};

/**
 * The channels, the rate and the exact number of frames of the first audio stream: false when they are not exact (a time base that is not one frame, or
 * ALAC in CAF, which says more frames than it has), undefined when ffprobe gave no answer. See docs/app/decoder-windowed.md
 */
export const probeAudio = async (source: string, codec: string | null): Promise<AudioLength | false | undefined> => {
  const probed = await probe(source, codec, 'stream=codec_name,sample_rate,channels,time_base,duration_ts:format=format_name', probeSchema);
  if (!probed) return undefined;
  const { answer: found, kind: probedBy } = probed;
  const [{ codec_name: streamCodec, sample_rate: rate, channels, time_base: timeBase, duration_ts: frames = 0 }] = found.streams;
  const sampleRate = Number(rate);
  const exact = timeBase === `1/${sampleRate}` && frames > 0 && !(streamCodec === 'alac' && found.format.format_name === 'caf');
  return exact && { probedBy, channels, sampleRate, frames };
};

/** The codec and the depth of the first audio stream as the library names them, and whether its samples are float */
export const probeFormat = async (source: string, libraryCodec: string | null) => {
  const found = (await probe(source, libraryCodec, 'stream=codec_name,sample_fmt,bits_per_sample,bits_per_raw_sample:format=format_name', formatSchema))
    ?.answer;
  if (!found) return undefined;
  const [{ codec_name: codec, sample_fmt: sampleFormat = '', bits_per_sample: stored, bits_per_raw_sample: raw }] = found.streams;
  const format = toProbedFormat({ codec, container: found.format.format_name, sampleFormat, bits: raw || stored || null });
  return { ...format, float: /^(flt|dbl)/.test(sampleFormat) };
};

/** The codec, the rate, the bit rate, the depth, the length and the tags (names in lower case) of a file that `music-metadata` can not read, as the library names the codec; undefined when ffprobe gave no answer. See docs/app/decoded-formats.md */
export const probeTrack = async (source: string) => {
  // the codec is what is asked here, so every decoder is one to ask
  const found = (await probe(source, null, 'stream=codec_name,sample_rate,bit_rate,bits_per_raw_sample:format=duration:format_tags', trackSchema))?.answer;
  // no audio stream (a video clip) is an answer: no other ffprobe is asked and nothing is recorded as a failure
  if (!found?.streams.length) return undefined;
  const [{ codec_name: codec, sample_rate: sampleRate, bit_rate: bitrate, bits_per_raw_sample: bitsPerSample }] = found.streams;
  const tags = Object.fromEntries(Object.entries(found.format.tags ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
  return { codec: toCodecName(codec), sampleRate, bitrate, bitsPerSample: bitsPerSample || undefined, duration: found.format.duration, tags };
};

const safeJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
