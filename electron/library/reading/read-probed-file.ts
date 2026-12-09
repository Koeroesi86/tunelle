import type { ICommonTagsResult } from 'music-metadata';
import { probeTrack } from '../../protocols/probe-audio';
import { isDecodedCodec } from '../../utils/is-supported';
import type { ReadFormat } from './read-audio-format';

/** The formats that `music-metadata` can not read (raw AC-3, E-AC-3, DTS and AMR, TTA, TAK, Musepack and `.3gp`), read with ffprobe. See docs/app/decoded-formats.md */
export const probedExtensions = ['.ac3', '.eac3', '.dts', '.amr', '.tta', '.tak', '.mpc', '.3gp'];

/** The codecs of the probed formats that keep every bit */
const losslessCodecs = ['TTA', 'TAK', 'ALAC'];

/** The tags and the format of a file that ffprobe read */
export type ProbedFile = { common: Partial<ICommonTagsResult>; format: ReadFormat & { duration?: number } };

/** `3/12` is track 3 of 12; a tag that is no number is left out */
const toPosition = (tag: string | undefined) => {
  const no = Number.parseInt((tag ?? '').split('/')[0] ?? '', 10);
  return Number.isNaN(no) ? undefined : no;
};

const toYear = (tag: string | undefined) => {
  const year = Number.parseInt(tag ?? '', 10);
  return Number.isNaN(year) ? undefined : year;
};

/** The format, the length and the tags (title, artist, album, year, track, disc and genre) of a file from ffprobe: it is not read when no ffprobe gives an answer, so the file is not stored while no decoder reads it. Runs in the main process, as the utility process that reads the tags has no `app` to find ffprobe with */
export const readProbedFile = async (fileName: string): Promise<ProbedFile> => {
  const probed = await probeTrack(fileName);
  if (!probed) throw new Error(`ffprobe can not read ${fileName}`);
  // a `.3gp` can hold speech codecs of phones that no ffmpeg of the app decodes (QCELP, EVRC)
  if (!isDecodedCodec(probed.codec)) throw new Error(`${probed.codec} of ${fileName} is not decoded`);
  const { tags } = probed;
  return {
    common: {
      title: tags.title,
      artist: tags.artist,
      albumArtist: tags.album_artist ?? tags.albumartist,
      album: tags.album,
      year: toYear(tags.date ?? tags.year),
      trackNumber: toPosition(tags.track),
      discNumber: toPosition(tags.disc ?? tags.disk),
      genres: tags.genre ? [tags.genre] : undefined,
    },
    format: {
      codec: probed.codec ?? undefined,
      sampleRate: probed.sampleRate,
      bitrate: probed.bitrate,
      bitsPerSample: probed.bitsPerSample,
      duration: probed.duration,
      lossless: losslessCodecs.includes(probed.codec ?? ''),
    },
  };
};
