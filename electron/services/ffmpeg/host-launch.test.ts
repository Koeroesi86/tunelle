import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFile } from 'child_process';
import { canRunOnHost, hostPermissionCommand, launch } from './host-launch';

vi.mock('child_process', () => ({ execFile: vi.fn() }));

describe('host launch', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('starts a program itself, or through flatpak-spawn --host with the bus watched', () => {
    expect(launch('/a/ffmpeg', ['-i', 'x'], false)).toEqual(['/a/ffmpeg', ['-i', 'x']]);
    expect(launch('/a/ffmpeg', ['-i', 'x'], true)).toEqual(['flatpak-spawn', ['--host', '--watch-bus', '/a/ffmpeg', '-i', 'x']]);
  });

  it('names the permission command with the id of the app', () => {
    vi.stubEnv('FLATPAK_ID', 'org.example.App');
    expect(hostPermissionCommand()).toBe('flatpak override --user --talk-name=org.freedesktop.Flatpak org.example.App');
  });

  it('can not run on the host outside a Flatpak, and asks flatpak-spawn inside one', async () => {
    vi.stubEnv('FLATPAK_ID', '');
    await expect(canRunOnHost()).resolves.toBe(false);
    expect(execFile).not.toHaveBeenCalled();

    vi.stubEnv('FLATPAK_ID', 'org.example.App');
    vi.mocked(execFile).mockImplementation(((_c: string, _a: string[], _o: unknown, callback: (error: Error | null) => void) =>
      callback(null)) as unknown as typeof execFile);
    await expect(canRunOnHost()).resolves.toBe(true);
    vi.mocked(execFile).mockImplementation(((_c: string, _a: string[], _o: unknown, callback: (error: Error | null) => void) =>
      callback(new Error('no'))) as unknown as typeof execFile);
    await expect(canRunOnHost()).resolves.toBe(false);
  });
});
