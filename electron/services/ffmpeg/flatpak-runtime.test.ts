import { afterEach, describe, expect, it, vi } from 'vitest';
import { isFlatpak } from './is-flatpak';
import { runtimeFfmpeg } from './flatpak-runtime';

describe('the Flatpak runtime', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is a Flatpak when FLATPAK_ID is set, in the process or in the environment that is passed', () => {
    expect(isFlatpak({})).toBe(false);
    expect(isFlatpak({ FLATPAK_ID: 'org.example.App' })).toBe(true);
    vi.stubEnv('FLATPAK_ID', 'org.example.App');
    expect(isFlatpak()).toBe(true);
  });

  it('has the fixed path of the runtime in a Flatpak, and none outside it', () => {
    vi.stubEnv('FLATPAK_ID', '');
    expect(runtimeFfmpeg()).toBeUndefined();

    vi.stubEnv('FLATPAK_ID', 'org.example.App');
    expect(runtimeFfmpeg()).toBe('/usr/bin/ffmpeg');
  });
});
