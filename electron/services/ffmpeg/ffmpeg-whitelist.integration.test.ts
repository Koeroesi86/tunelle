// Needs the real ffmpeg with network protocols and a real HTTP server: that the whitelists keep a binary of the user from opening a URL that a crafted file names, which the bundled build (no network) can not show
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile, execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { inputSafety } from './ffmpeg-safety';
import { sampleFlac, sampleSamples } from './ffmpeg-sample';

const run = promisify(execFile);

/** `TUNELLE_NETWORK_FFMPEG`, else the `ffmpeg` of the PATH, when it has the http protocol; the test is skipped without one. See docs/app/custom-ffmpeg.md */
const findNetworkFfmpeg = () =>
  [process.env.TUNELLE_NETWORK_FFMPEG || 'ffmpeg', 'ffmpeg'].find((program) => {
    try {
      return /^\s+http$/m.test(execFileSync(program, ['-hide_banner', '-protocols'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    } catch {
      return false;
    }
  });

const network = findNetworkFfmpeg();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tunelle-whitelist-'));
const requests: string[] = [];
let server: http.Server;
let url = '';

const decode = (input: string, safety: string[], format: string[] = []) =>
  run(network ?? 'ffmpeg', ['-v', 'error', ...safety, ...format, '-i', input, '-f', 's16le', 'pipe:1'], { encoding: 'buffer', timeout: 20000 });

describe.skipIf(!network)('the whitelists with an ffmpeg that has network', () => {
  beforeAll(async () => {
    server = http.createServer((request, response) => {
      requests.push(request.url ?? '');
      response.end(sampleFlac);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/sample.flac`;
  });

  afterAll(() => {
    server.close();
    fs.rmSync(temp, { recursive: true, force: true });
  });

  it('opens the URL without the whitelists, so the test can see a request', async () => {
    requests.length = 0;
    const { stdout } = await decode(url, []);

    expect(requests).toEqual(['/sample.flac']);
    expect(stdout.equals(sampleSamples)).toBe(true);
  });

  it('does not open a URL that is given as the input', async () => {
    requests.length = 0;

    await expect(decode(url, inputSafety())).rejects.toThrow();
    expect(requests).toEqual([]);
  });

  it('does not open a URL that a playlist file names, with the protocol or with the format whitelist alone', async () => {
    const playlist = path.join(temp, 'crafted.m3u8');
    fs.writeFileSync(playlist, `#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\n${url}\n#EXT-X-ENDLIST\n`);
    requests.length = 0;

    await expect(decode(playlist, inputSafety())).rejects.toThrow();
    await expect(decode(playlist, ['-protocol_whitelist', 'file,pipe'])).rejects.toThrow();
    await expect(decode(playlist, ['-format_whitelist', 'flac'])).rejects.toThrow();
    expect(requests).toEqual([]);
  });

  it('does not open a URL that a concat file names', async () => {
    const list = path.join(temp, 'crafted.ffconcat');
    fs.writeFileSync(list, `ffconcat version 1.0\nfile '${url}'\n`);
    requests.length = 0;

    await expect(decode(list, inputSafety(), ['-safe', '0'])).rejects.toThrow();
    expect(requests).toEqual([]);
  });
});
