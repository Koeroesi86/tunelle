import childProcess from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import { describe, expect, it, vi } from 'vitest';

const { devEngine } = createRequire(import.meta.url)('./dev-engine');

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
});
