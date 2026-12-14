import childProcess from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import { join } from 'path';
import { describe, expect, it, vi } from 'vitest';

const { buildMediaControls } = createRequire(import.meta.url)('./build-media-controls');

const cargo = (_program: string, args: string[]) => (args[0] === 'metadata' ? JSON.stringify({ packages: [] }) : '');

describe('buildMediaControls', () => {
  it.each([
    ['darwin', 'libtunelle_media_controls.dylib'],
    ['win32', 'tunelle_media_controls.dll'],
  ] as const)('builds the addon of %s, names it as one and writes the licenses of its crates', (platform, library) => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue(platform);
    const run = vi.spyOn(childProcess, 'execFileSync').mockImplementation(cargo as never);
    const write = vi.spyOn(fs, 'writeFileSync').mockImplementation(() => undefined);
    const copy = vi.spyOn(fs, 'copyFileSync').mockImplementation(() => undefined);

    buildMediaControls();

    expect(run.mock.calls[0][1]).toEqual(['build', '--release', '--locked', '--manifest-path', expect.stringContaining(join('media-controls', 'Cargo.toml'))]);
    expect(write).toHaveBeenCalledWith(
      expect.stringContaining(join('media-controls', 'target', 'release', 'THIRD-PARTY-LICENSES.txt')),
      expect.stringContaining('Copyright (c) 2021 Aldo Acevedo')
    );
    expect(copy).toHaveBeenCalledWith(expect.stringContaining(library), expect.stringContaining('media-controls.node'));
  });
});
