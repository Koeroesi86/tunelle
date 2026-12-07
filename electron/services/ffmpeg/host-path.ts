import { stat } from 'fs/promises';
import { sessionBus } from '@homebridge/dbus-native';
import { isFlatpak } from './is-flatpak';

/** Where the document portal puts the files that a dialog of the sandbox returned: `/run/user/<uid>/doc/<id>/<name>` */
const portalPath = /^\/run\/user\/\d+\/doc\/[^/]+\//;

const nulTerminated = (path: string) => Buffer.from(`${path}\0`);

const fromBytes = (bytes: unknown) => (Buffer.isBuffer(bytes) ? bytes.toString('utf8').replace(/\0+$/, '') : undefined);

/** `GetHostPaths` answers `a{ayay}`: the portal path of each file and its path on the host */
const hostPathIn = (reply: unknown, path: string) =>
  Array.isArray(reply)
    ? reply
        .filter((entry): entry is unknown[] => Array.isArray(entry))
        .map(([key, value]) => (fromBytes(key) === path ? fromBytes(value) : undefined))
        .find((host) => host)
    : undefined;

/** The path on the host of a file that the dialog of a Flatpak returned (`GetHostPaths` of `org.freedesktop.portal.Documents`, version 5 of the portal). `undefined` outside a Flatpak, for a path that is not the portal's, and when the portal is older or does not answer. See docs/app/custom-ffmpeg-flatpak.md */
export const hostPathOf = (path: string): Promise<string | undefined> => {
  if (!isFlatpak() || !portalPath.test(path)) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    try {
      sessionBus().invoke(
        {
          path: '/org/freedesktop/portal/documents',
          destination: 'org.freedesktop.portal.Documents',
          interface: 'org.freedesktop.portal.Documents',
          member: 'GetHostPaths',
          signature: 'aay',
          body: [[nulTerminated(path)]],
        },
        (error, reply) => resolve(error ? undefined : hostPathIn(reply, path))
      );
    } catch {
      resolve(undefined);
    }
  });
};

/** Folders where the sandbox has files of its own under the paths of the host: what is there is not the file that the user chose */
const sandboxFolders = /^\/(usr|bin|sbin|app)\//;

/** The program to store for a chosen file: its host path when the sandbox sees that file too (a folder given with `--filesystem`), so `ffprobe` beside it is found; a host path that the sandbox does not see, run with `flatpak-spawn --host` (option C); else the path of the dialog */
export const chosenFfmpeg = async (file: string): Promise<{ path: string; host: boolean }> => {
  const host = await hostPathOf(file);
  const chosen = host ?? file;
  if (isFlatpak() && sandboxFolders.test(chosen)) return { path: chosen, host: true };
  const visible = host ? await stat(host).catch(() => undefined) : undefined;
  if (host && visible?.isFile()) return { path: host, host: false };
  return host ? { path: host, host: true } : { path: file, host: false };
};
