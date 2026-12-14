import childProcess from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import { delimiter, join } from 'path';
import { describe, expect, it, vi } from 'vitest';

const { buildEngine } = createRequire(import.meta.url)('./build-engine');

describe('buildEngine', () => {
  it('builds the release binary with the device output and writes the licenses of the crates', () => {
    const run = vi.spyOn(childProcess, 'execFileSync').mockImplementation(((_program: string, args: string[]) =>
      args[0] === 'metadata'
        ? JSON.stringify({
            packages: [
              { name: 'tunelle-engine', version: '0.0.0', source: null, manifest_path: join('own', 'Cargo.toml') },
              { name: 'cpal', version: '0.18.2', license: 'Apache-2.0', source: 'registry', manifest_path: join('crates', 'cpal', 'Cargo.toml') },
            ],
          })
        : '') as never);
    vi.spyOn(fs, 'readdirSync').mockImplementation(((folder: string) => ['Cargo.toml', folder.includes('native') ? 'NOTICE' : 'LICENSE']) as never);
    vi.spyOn(fs, 'readFileSync').mockImplementation(((path: string) => (path.endsWith('NOTICE') ? 'the adapted code\n' : 'the license text\n')) as never);
    const write = vi.spyOn(fs, 'writeFileSync').mockImplementation(() => undefined);

    buildEngine();

    expect(run.mock.calls[0][2]).toHaveProperty('env.PATH', expect.stringContaining(`${delimiter}${join(os.homedir(), '.cargo', 'bin')}`));
    expect(run.mock.calls[0][1]).toEqual(expect.arrayContaining(['build', '--release', '--locked', 'device']));
    expect(write).toHaveBeenCalledWith(
      expect.stringContaining('THIRD-PARTY-LICENSES.txt'),
      '## cpal 0.18.2 (Apache-2.0)\n\nthe license text\n\nthe adapted code\n'
    );
  });
});
