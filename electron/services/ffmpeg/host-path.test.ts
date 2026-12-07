import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chosenFfmpeg, hostPathOf } from './host-path';

const bus = vi.hoisted(() => ({ invoke: vi.fn() }));
const stat = vi.hoisted(() => vi.fn());

vi.mock('@homebridge/dbus-native', () => ({ sessionBus: () => bus }));
vi.mock('fs/promises', () => ({ stat }));

const portal = '/run/user/1000/doc/abc123/ffmpeg';
const answer = (reply: unknown, error: { name: string; message: string } | null = null) =>
  bus.invoke.mockImplementation((_message, callback) => callback(error, reply));

describe('hostPathOf', () => {
  beforeEach(() => {
    bus.invoke.mockReset();
    stat.mockReset();
    vi.stubEnv('FLATPAK_ID', 'org.example.App');
  });

  it('asks the portal with the NUL terminated path and reads the host path', async () => {
    answer([[Buffer.from(`${portal}\0`), Buffer.from('/home/user/bin/ffmpeg\0')]]);
    await expect(hostPathOf(portal)).resolves.toBe('/home/user/bin/ffmpeg');
    expect(bus.invoke.mock.calls[0]?.[0]).toMatchObject({ member: 'GetHostPaths', signature: 'aay', body: [[Buffer.from(`${portal}\0`)]] });
  });

  it('asks nothing outside a Flatpak or for a path that is not the portal`s', async () => {
    await expect(hostPathOf('/home/user/bin/ffmpeg')).resolves.toBeUndefined();
    vi.stubEnv('FLATPAK_ID', '');
    await expect(hostPathOf(portal)).resolves.toBeUndefined();
    expect(bus.invoke).not.toHaveBeenCalled();
  });

  it('has no host path when the portal is older, fails or sends something else', async () => {
    answer(undefined, { name: 'org.freedesktop.DBus.Error.UnknownMethod', message: 'no' });
    await expect(hostPathOf(portal)).resolves.toBeUndefined();
    answer([[Buffer.from('/run/user/1000/doc/other/x\0'), Buffer.from('/x\0')]]);
    await expect(hostPathOf(portal)).resolves.toBeUndefined();
    answer('nothing');
    await expect(hostPathOf(portal)).resolves.toBeUndefined();
    bus.invoke.mockImplementation(() => {
      throw new Error('no bus');
    });
    await expect(hostPathOf(portal)).resolves.toBeUndefined();
  });
});

describe('chosenFfmpeg', () => {
  beforeEach(() => {
    bus.invoke.mockReset();
    stat.mockReset();
    vi.stubEnv('FLATPAK_ID', 'org.example.App');
    answer([[Buffer.from(`${portal}\0`), Buffer.from('/home/user/bin/ffmpeg\0')]]);
  });

  it('is the host path when the sandbox sees that file, so ffprobe beside it is found', async () => {
    stat.mockResolvedValue({ isFile: () => true });
    await expect(chosenFfmpeg(portal)).resolves.toEqual({ path: '/home/user/bin/ffmpeg', host: false });
  });

  it('is a program of the host when the sandbox does not see the host path', async () => {
    stat.mockRejectedValue(new Error('ENOENT'));
    await expect(chosenFfmpeg(portal)).resolves.toEqual({ path: '/home/user/bin/ffmpeg', host: true });
  });

  it.each(['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/bin/ffmpeg'])(
    'is a program of the host for %s, where the sandbox has a file of its own',
    async (path) => {
      stat.mockResolvedValue({ isFile: () => true });
      answer([[Buffer.from(`${portal}\0`), Buffer.from(`${path}\0`)]]);
      await expect(chosenFfmpeg(portal)).resolves.toEqual({ path, host: true });
      await expect(chosenFfmpeg(path)).resolves.toEqual({ path, host: true });
    }
  );

  it('is a path like any other outside a Flatpak', async () => {
    vi.stubEnv('FLATPAK_ID', '');
    await expect(chosenFfmpeg('/usr/bin/ffmpeg')).resolves.toEqual({ path: '/usr/bin/ffmpeg', host: false });
  });

  it('is the path of the dialog when the portal gives no host path, and outside the portal', async () => {
    answer(undefined, { name: 'x', message: 'old portal' });
    await expect(chosenFfmpeg(portal)).resolves.toEqual({ path: portal, host: false });
    await expect(chosenFfmpeg('/opt/ffmpeg')).resolves.toEqual({ path: '/opt/ffmpeg', host: false });
  });
});
