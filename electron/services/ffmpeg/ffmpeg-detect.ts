import { execFile } from 'child_process';
import { realpath, stat } from 'fs/promises';
import { homedir } from 'os';
import { delimiter, join, posix } from 'path';
import { hostPermissionCommand } from '@shared/ffmpeg/host-permission';
import type { FfmpegDetection } from '@shared/ffmpeg/schema';
import { bundledDecoder, customFfmpegPath } from '../../protocols/ffmpeg-program';
import { probeFfmpeg } from './ffmpeg-probe';
import { canRunOnHost, launch } from './host-launch';
import { isFlatpak } from './is-flatpak';

/** The folders that a package manager or an installer puts ffmpeg in, besides `PATH` */
const usualFolders = (): string[] => {
  const home = homedir();
  if (process.platform === 'win32')
    return ['C:\\ffmpeg\\bin', 'C:\\Program Files\\ffmpeg\\bin', 'C:\\ProgramData\\chocolatey\\bin', join(home, 'scoop', 'shims')];
  if (process.platform === 'darwin') return ['/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin'];
  return ['/usr/bin', '/usr/local/bin', '/snap/bin', posix.join(home, '.local', 'bin'), '/home/linuxbrew/.linuxbrew/bin'];
};

const programName = () => (process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');

/** The real path of a file that is there, so that a link and its target count once; undefined when there is none */
const existing = async (file: string) => {
  const real = await realpath(file).catch(() => undefined);
  return real && (await stat(real).then((found) => found.isFile())) ? real : undefined;
};

/** Prints the real path of the `ffmpeg` of `PATH` and of each argument that is a program; the arguments are never part of the script */
const hostScript = 'for f in "$(command -v ffmpeg)" "$@"; do [ -f "$f" ] && [ -x "$f" ] && readlink -f "$f"; done; exit 0';

/** The programs of the host, seen from a Flatpak that has the permission. See docs/app/custom-ffmpeg-flatpak.md */
const hostPrograms = () =>
  new Promise<string[]>((resolve) => {
    const candidates = usualFolders().map((folder) => posix.join(folder, 'ffmpeg'));
    const [command, args] = launch('sh', ['-c', hostScript, 'sh', ...candidates], true);
    execFile(command, args, { timeout: 10_000 }, (error, stdout) => resolve(error ? [] : stdout.split('\n').filter(Boolean)));
  });

const localPrograms = async () => {
  const folders = [...(process.env.PATH ?? '').split(delimiter), ...usualFolders()].filter(Boolean);
  const files = await Promise.all(folders.map((folder) => existing(join(folder, programName()))));
  const own = await Promise.all([bundledDecoder().ffmpeg, customFfmpegPath()].map((file) => (file ? existing(file) : undefined)));
  return files.filter((file): file is string => file !== undefined && !own.includes(file));
};

/** A program of the last search: the page chooses one by its number and never sends a path. See docs/app/custom-ffmpeg-detect.md */
interface Found {
  path: string;
  host: boolean;
}

let found: Found[] = [];

/** `TUNELLE_FFMPEG_DETECT=none` finds nothing, to see the page that tells how to install one (`npm run dev`). See docs/app/custom-ffmpeg-detect.md */
const simulatesNone = () => process.env.TUNELLE_FFMPEG_DETECT === 'none';

/** The programs, each probed like a chosen one, with what it adds to the bundled one */
const probeAll = async (programs: string[], host: boolean) => {
  const paths = [...new Set(programs)];
  const [probes, bundled] = await Promise.all([Promise.all(paths.map((path) => probeFfmpeg(path, host))), probeFfmpeg(bundledDecoder().ffmpeg)]);
  found = paths.map((path) => ({ path, host }));
  return paths.map((path, index) => ({
    path,
    version: probes[index].version,
    usable: probes[index].usable,
    reason: probes[index].reason,
    added: probes[index].decoders.filter((decoder) => !bundled.decoders.includes(decoder)),
  }));
};

/** The ffmpeg programs of `PATH` and of the usual folders, of the host in a Flatpak. Nothing found is used until the user chooses it */
export const detectFfmpegs = async (): Promise<FfmpegDetection> => {
  if (simulatesNone()) return { detected: [] };
  if (!isFlatpak()) return { detected: await probeAll(await localPrograms(), false) };
  // without the permission the host can not be searched, so the page is told how to allow it
  if (!(await canRunOnHost())) return { detected: [], hostCommand: hostPermissionCommand(process.env.FLATPAK_ID) };
  return {
    detected: await probeAll(
      (await hostPrograms()).filter((file) => file !== customFfmpegPath()),
      true
    ),
  };
};

/** The program that the last search found at this number; undefined for a number it did not give */
export const detectedFfmpeg = (index: number): Found | undefined => found[index];
