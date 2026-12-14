import childProcess from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import { describe, expect, it, vi } from 'vitest';

const { builtEngine, devEngine } = createRequire(import.meta.url)('./dev-engine');

describe('devEngine', () => {
  it('builds the engine and says where it is', () => {
    const run = vi.spyOn(childProcess, 'execFileSync').mockReturnValue('{"packages":[]}');
    vi.spyOn(fs, 'writeFileSync').mockImplementation(() => undefined);

    expect(devEngine({}).TUNELLE_ENGINE).toContain('tunelle-engine');
    expect(run).toHaveBeenCalled();
  });

  it('keeps the engine that the user chose', () => {
    const run = vi.spyOn(childProcess, 'execFileSync');
    run.mockClear();

    expect(devEngine({ TUNELLE_ENGINE: 'mine' })).toEqual({ TUNELLE_ENGINE: 'mine' });
    expect(run).not.toHaveBeenCalled();
  });

  it('runs without the engine when it can not be built', () => {
    vi.spyOn(childProcess, 'execFileSync').mockImplementation(() => {
      throw new Error('spawnSync cargo ENOENT');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(devEngine({})).toEqual({});
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('cargo ENOENT'));
  });

  it.each<[NodeJS.Platform, boolean]>([
    ['linux', true],
    ['darwin', false],
  ])('names the packages of ALSA when the build fails on %s: %s', (platform, named) => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue(platform);
    vi.spyOn(childProcess, 'execFileSync').mockImplementation(() => {
      throw new Error('unable to find library -lasound');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    devEngine({});

    expect(String(warn.mock.lastCall?.[0]).includes('alsa-lib-devel')).toBe(named);
  });
});

describe('builtEngine', () => {
  it('says where the engine is only when it was built, without building it', () => {
    const run = vi.spyOn(childProcess, 'execFileSync');
    run.mockClear();
    const exists = vi.spyOn(fs, 'existsSync').mockReturnValue(true);

    expect(builtEngine({}).TUNELLE_ENGINE).toContain('tunelle-engine');
    expect(builtEngine({ TUNELLE_ENGINE: 'mine' })).toEqual({ TUNELLE_ENGINE: 'mine' });
    exists.mockReturnValue(false);
    expect(builtEngine({})).toEqual({});
    expect(run).not.toHaveBeenCalled();
  });
});
