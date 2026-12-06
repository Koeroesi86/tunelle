import { realpath, stat } from 'fs/promises';
import { homedir } from 'os';
import { delimiter, join } from 'path';
import type { DetectedFfmpeg } from '@shared/ffmpeg/schema';
import { bundledDecoder, customFfmpegPath } from '../../protocols/ffmpeg-program';
import { probeFfmpeg } from './ffmpeg-probe';
import { isFlatpak } from './is-flatpak';

/** The folders that a package manager or an installer puts ffmpeg in, besides `PATH` */
const usualFolders = (): string[] => {
  const home = homedir();
  if (process.platform === 'win32')
    return ['C:\\ffmpeg\\bin', 'C:\\Program Files\\ffmpeg\\bin', 'C:\\ProgramData\\chocolatey\\bin', join(home, 'scoop', 'shims')];
  if (process.platform === 'darwin') return ['/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin'];
  return ['/usr/bin', '/usr/local/bin', '/snap/bin', join(home, '.local', 'bin'), '/home/linuxbrew/.linuxbrew/bin'];
};

const programName = () => (process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');

/** The real path of a file that is there, so that a link and its target count once; undefined when there is none */
const existing = async (file: string) => {
  const real = await realpath(file).catch(() => undefined);
  return real && (await stat(real).then((found) => found.isFile())) ? real : undefined;
};

/** The paths of the last search: the page chooses one by its number and never sends a path. See docs/app/custom-ffmpeg.md */
let found: string[] = [];

/** `TUNELLE_FFMPEG_DETECT=none` finds nothing, to see the page that tells how to install one (`npm run dev`). See docs/app/custom-ffmpeg.md */
const simulatesNone = () => process.env.TUNELLE_FFMPEG_DETECT === 'none';

/** The ffmpeg programs of `PATH` and of the usual folders, probed like a chosen one. Nothing found is used until the user chooses it; the sandbox of a Flatpak does not see the host, so it finds none there */
export const detectFfmpegs = async (): Promise<DetectedFfmpeg[]> => {
  if (isFlatpak() || simulatesNone()) return [];
  const folders = [...(process.env.PATH ?? '').split(delimiter), ...usualFolders()].filter(Boolean);
  const files = await Promise.all(folders.map((folder) => existing(join(folder, programName()))));
  const own = await Promise.all([bundledDecoder().ffmpeg, customFfmpegPath()].map((file) => (file ? existing(file) : undefined)));
  const paths = [...new Set(files)].filter((file): file is string => file !== undefined && !own.includes(file));
  const [probes, bundled] = await Promise.all([Promise.all(paths.map((path) => probeFfmpeg(path))), probeFfmpeg(bundledDecoder().ffmpeg)]);
  found = paths;
  return paths.map((path, index) => ({
    path,
    version: probes[index].version,
    usable: probes[index].usable,
    reason: probes[index].reason,
    added: probes[index].decoders.filter((decoder) => !bundled.decoders.includes(decoder)),
  }));
};

/** The path that the last search found at this number; undefined for a number it did not give */
export const detectedFfmpegPath = (index: number): string | undefined => found[index];
