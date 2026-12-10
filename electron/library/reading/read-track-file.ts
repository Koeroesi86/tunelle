import { parseFile } from 'music-metadata';
import type { IAudioMetadata, ICommonTagsResult, IPicture } from 'music-metadata';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import slugify from 'slugify';
import type { Track } from '@shared/types/library';
import readAudioFormat from './read-audio-format';
import { readAlacConfig } from './read-alac-config';
import type { ReadFormat } from './read-audio-format';
import { readDstDuration } from './read-dst-duration';
import { readLargeWave } from './read-large-wave';
import type { LargeWave } from './read-large-wave';
import type { ProbedFile } from './read-probed-file';
import readLoudness from './read-loudness';
import normalizePath from '../../utils/normalize-path';
import { getAlbumArtFolder } from '../../utils/album-art-folder';
import { hasErrorCode } from '@shared/utils/has-error-code';

const albumArtFolders = new Set<string>();

const ignore = (error: unknown, code: string) => {
  if (!hasErrorCode(error, code)) throw error;
};

/** The wx flag fails when the file exists, so there is no gap between the check and the write; the folder is made once for each process */
const writeNewPicture = (folderPath: string, filePath: string, data: Uint8Array) => {
  if (!albumArtFolders.has(folderPath)) {
    fs.mkdirSync(folderPath, { recursive: true });
    albumArtFolders.add(folderPath);
  }

  try {
    fs.writeFileSync(filePath, data, { flag: 'wx' });
  } catch (error) {
    // a file that exists is the picture already
    ignore(error, 'EEXIST');
  }
};

const writePicture = (folderPath: string, filePath: string, data: Uint8Array) => {
  try {
    writeNewPicture(folderPath, filePath, data);
  } catch (error) {
    ignore(error, 'ENOENT');
    // the folder is gone (the user cleared it while the app ran), so it is made again, once
    albumArtFolders.delete(folderPath);
    writeNewPicture(folderPath, filePath, data);
  }
};

/** Leaves room in a name of 255 bytes (143 on eCryptfs) for the hash and `-optimized.png.part`. See docs/app/album-covers.md */
const maxSlugBytes = 80;

/** The album as the start of a file name that every system accepts, cut between two characters */
const coverSlug = (album: string) => {
  const slug = slugify(album, { remove: /[*+~./()'",!:@\\?#\p{Cc}]/gu, lower: true });
  return slug.slice(0, new TextEncoder().encodeInto(slug, new Uint8Array(maxSlugBytes)).read);
};

/** A cover that can not be written leaves the track without one */
const parsePicture = (picture: IPicture, album: string, appDataPath: string): string | null => {
  const extension = picture.format.replace(/^image\//, '').replace(/^jpeg$/, 'jpg');
  if (!extension) return null;

  const folderPath = path.resolve(getAlbumArtFolder(appDataPath));
  const fileHash = crypto.createHash('md5').update(Buffer.from(picture.data).toString('base64')).digest('hex');
  const filePath = path.resolve(folderPath, `./${coverSlug(album)}-${fileHash}.${extension}`);

  try {
    writePicture(folderPath, filePath, picture.data);
  } catch (error) {
    console.error(`Could not write the cover ${filePath}`, error);
    return null;
  }

  return path.basename(filePath);
};

/** What a track is made of: the tags and the format of a file, which a Wave64 or RF64 file has only in part */
interface ReadMeta {
  common: Partial<ICommonTagsResult>;
  format: ReadFormat & Pick<IAudioMetadata['format'], 'duration'>;
  native: IAudioMetadata['native'];
}

/** The display credit of the tags, or the list joined as `A & B` and `A, B & C`, which is what `music-metadata` 12 gave for several artists */
const toCredit = (credit: string | undefined, list: string[] | undefined) =>
  credit || (list && list.length > 2 ? `${list.slice(0, -1).join(', ')} & ${list.at(-1)}` : list?.join(' & ')) || '';

const transformMeta = ({ common: metadata, format, native }: ReadMeta, fileName: string, appDataPath: string): Track => ({
  path: normalizePath(fileName),
  artist: toCredit(metadata.artist, metadata.artists),
  albumArtist: toCredit(metadata.albumArtist, metadata.albumArtists),
  album: metadata.album ? `${metadata.album}` : '',
  title: metadata.title || '',
  year: metadata.year || '',
  track: metadata.trackNumber || '',
  disk: metadata.discNumber || '',
  genre: metadata.genres?.[0] || '',
  picture: metadata.picture && metadata.picture[0] ? parsePicture(metadata.picture[0], metadata.album || '', appDataPath) : null,
  duration: format.duration ?? null,
  ...readAudioFormat(format),
  ...readLoudness(metadata, native),
});

const withoutNative = (wave: LargeWave): ReadMeta => ({ ...wave, native: {} });

const readWave64 = async (fileName: string): Promise<ReadMeta> => {
  const wave = await readLargeWave(fileName);
  if (!wave) throw new Error(`${fileName} is not a Wave64 file`);
  return withoutNative(wave);
};

/** `music-metadata` skips the sound chunk of a DST file, so its length is read from the file. See docs/app/decoded-formats.md */
const withDstDuration = async (fileName: string, meta: IAudioMetadata): Promise<ReadMeta> => ({
  ...meta,
  format: { ...meta.format, duration: await readDstDuration(fileName) },
});

/** `music-metadata` reads no depth for ALAC in CAF, and the rate of the sample entry for an MP4, which can not hold 96 kHz. See docs/app/decoder-formats.md */
const withAlacConfig = async (fileName: string, meta: IAudioMetadata): Promise<ReadMeta> => {
  if (meta.format.codec !== 'ALAC') return meta;
  return { ...meta, format: { ...meta.format, ...(await readAlacConfig(fileName)) } };
};

/** What `music-metadata` leaves out of a file, or gets wrong, is read from the file */
const completeMeta = (fileName: string, meta: IAudioMetadata) =>
  /^dst/i.test(meta.format.codec ?? '') ? withDstDuration(fileName, meta) : withAlacConfig(fileName, meta);

/** Raw AC-3, E-AC-3, DTS, AMR, TTA, TAK and Musepack files come with the tags and format that ffprobe read in the main process, as `music-metadata` refuses them. Wave64 and RF64 files are read by `readLargeWave`, as `music-metadata` reads neither: it fails on the first and finds no format in the second. See docs/app/decoded-formats.md */
const readMeta = async (fileName: string, probed?: ProbedFile): Promise<ReadMeta> => {
  if (probed) return { ...probed, native: {} };
  if (path.extname(fileName).toLowerCase() === '.w64') return readWave64(fileName);
  const meta = await parseFile(fileName);
  if (meta.format.codec) return completeMeta(fileName, meta);
  const wave = await readLargeWave(fileName);
  return wave ? withoutNative(wave) : meta;
};

/** Read the tags of a file and write its picture into the album art folder of the app data */
export const readTrackFile = async (fileName: string, appDataPath: string, probed?: ProbedFile): Promise<Track> =>
  transformMeta(await readMeta(fileName, probed), fileName, appDataPath);
