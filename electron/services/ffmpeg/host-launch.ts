import { execFile } from 'child_process';
import { isFlatpak } from './is-flatpak';

/** The program that runs a command on the host from a Flatpak. See docs/app/custom-ffmpeg-flatpak.md */
const spawner = 'flatpak-spawn';

/** What to start for a program: itself, or `flatpak-spawn --host` with it. `--watch-bus` ends the host process when this one goes away */
export const launch = (program: string, args: string[], host: boolean): [string, string[]] =>
  host ? [spawner, ['--host', '--watch-bus', program, ...args]] : [program, args];

/** Whether a program of the host can be run: false outside a Flatpak and without the permission */
export const canRunOnHost = (): Promise<boolean> =>
  isFlatpak()
    ? new Promise((resolve) => {
        execFile(spawner, ['--host', 'true'], { windowsHide: true, timeout: 10_000 }, (error) => resolve(!error));
      })
    : Promise.resolve(false);
