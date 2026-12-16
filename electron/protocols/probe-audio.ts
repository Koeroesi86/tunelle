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
        channel_layout: z.string().optional(),
        time_base: z.string(),
        duration_ts: z.number().optional(),
        start_pts: z.number().optional(),
        initial_padding: z.number().optional(),
      })
    )
    .min(1),
  format: z.object({ format_name: z.string() }),
});

interface AudioLength {
  /** The decoder whose ffprobe gave the frames: its ffmpeg decodes them first */
  probedBy: Decoder['kind'];
  channels: number;
  /** The speakers, when ffprobe names a layout that is in `channelMasks` */
  channelMask?: number;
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

/** The layouts of ffmpeg of more than two channels and the speakers of each, as a WAV header says them */
const channelMasks = new Map([
  ['2.1', 0xb],
  ['3.0', 0x7],
  ['3.0(back)', 0x103],
  ['3.1', 0xf],
  ['4.0', 0x107],
  ['quad', 0x33],
  ['quad(side)', 0x603],
  ['4.1', 0x10f],
  ['5.0', 0x37],
  ['5.0(side)', 0x607],
  ['5.1', 0x3f],
  ['5.1(side)', 0x60f],
  ['6.0', 0x707],
  ['6.1', 0x70f],
  ['7.0', 0x637],
  ['7.1', 0x63f],
]);

/** The time base of the MP3 demuxer, a common multiple of the rates */
const mp3TimeBase = 14112000;

/** The frames of the decode from what ffprobe says, undefined when they are not exact (Opus counts its pre-skip, MP3 needs a gapless header). See docs/app/decoder-lossy-windows.md */
const exactFrames = (stream: z.output<typeof probeSchema>['streams'][number], container: string) => {
  const { codec_name: codec, time_base: timeBase, duration_ts: ticks = 0, start_pts: first = 0, initial_padding: padding = 0 } = stream;
  const rate = Number(stream.sample_rate);
  if (codec === 'mp3') {
    const perFrame = mp3TimeBase / rate;
    return timeBase === `1/${mp3TimeBase}` && first > 0 && Number.isInteger(perFrame) && ticks % perFrame === 0 ? ticks / perFrame : undefined;
  }
  const frames = codec === 'opus' ? ticks - padding : ticks;
  const exact = timeBase === `1/${rate}` && frames > 0 && !(codec === 'alac' && container === 'caf');
  return exact ? frames : undefined;
};

/**
 * The channels, the rate and the exact number of frames of the first audio stream: false when they are not exact (a time base that is not one frame, or
 * ALAC in CAF, which says more frames than it has), undefined when ffprobe gave no answer. See docs/app/decoder-windowed.md
 */
export const probeAudio = async (source: string, codec: string | null): Promise<AudioLength | false | undefined> => {
  const probed = await probe(
    source,
    codec,
    'stream=codec_name,sample_rate,channels,channel_layout,time_base,duration_ts,start_pts,initial_padding:format=format_name',
    probeSchema
  );
  if (!probed) return undefined;
  const { answer: found, kind: probedBy } = probed;
  const [stream] = found.streams;
  const frames = exactFrames(stream, found.format.format_name);
  const channelMask = channelMasks.get(stream.channel_layout ?? '');
  return frames !== undefined && { probedBy, channels: stream.channels, channelMask, sampleRate: Number(stream.sample_rate), frames };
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
