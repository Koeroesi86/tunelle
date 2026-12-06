import path from 'path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryFs } from '../../test-memory-fs';

vi.mock('fs', () => memoryFs.sync);

const loadState = async () => {
  vi.resetModules();
  return import('./ffmpeg-state');
};
const file = path.join('/data', 'custom-ffmpeg.json');

describe('ffmpeg state', () => {
  beforeEach(() => {
    memoryFs.reset();
    global._appDataPath = '/data';
  });

  it('has no path and no records when there is no file', async () => {
    const { readFfmpegState } = await loadState();

    expect(readFfmpegState()).toEqual({ path: undefined, host: false, records: [], useRuntime: true });
  });

  it('has the defaults when the file is not JSON or not the shape', async () => {
    memoryFs.sync.mkdirSync('/data');
    memoryFs.sync.writeFileSync(file, '{"path": 5, "records": "x"}');
    const { readFfmpegState } = await loadState();

    expect(readFfmpegState()).toEqual({ path: undefined, host: false, records: [], useRuntime: true });
  });

  it('keeps the chosen path across a restart and drops the records of the binary before', async () => {
    const first = await loadState();
    first.recordFfmpegEvent('failed', 'FLAC', '/a.flac');
    first.chooseFfmpegPath('/usr/bin/ffmpeg');
    const second = await loadState();

    expect(second.readFfmpegState()).toEqual({ path: '/usr/bin/ffmpeg', host: false, records: [], useRuntime: true });
  });

  it('counts an event of a codec, names its tracks once and keeps the last error', async () => {
    const { recordFfmpegEvent, readFfmpegState } = await loadState();
    recordFfmpegEvent('fallback', 'AAC', '/a.m4a', 'one');
    recordFfmpegEvent('fallback', 'AAC', '/b.m4a', 'two');
    recordFfmpegEvent('fallback', 'AAC', '/a.m4a');
    recordFfmpegEvent('failed', 'AAC', '/c.m4a', 'three');

    expect(readFfmpegState().records).toEqual(
      expect.arrayContaining([
        { codec: 'AAC', kind: 'fallback', count: 3, tracks: ['/b.m4a', '/a.m4a'], lastError: 'two' },
        { codec: 'AAC', kind: 'failed', count: 1, tracks: ['/c.m4a'], lastError: 'three' },
      ])
    );
  });

  it('keeps at most 20 tracks of a record', async () => {
    const { recordFfmpegEvent, readFfmpegState } = await loadState();
    Array.from({ length: 25 }, (_, index) => recordFfmpegEvent('failed', 'AAC', `/${index}.m4a`));

    expect(readFfmpegState().records[0].tracks).toHaveLength(20);
    expect(readFfmpegState().records[0].tracks.at(-1)).toBe('/24.m4a');
  });

  it('uses the runtime by default, also for an old file without the field, and keeps the switch across choose, reset and records', async () => {
    memoryFs.sync.mkdirSync('/data');
    memoryFs.sync.writeFileSync(file, '{"path": "/x/ffmpeg", "records": []}');
    const { readFfmpegState, setUseRuntime, chooseFfmpegPath, resetFfmpegPath, recordFfmpegEvent } = await loadState();
    expect(readFfmpegState().useRuntime).toBe(true);

    setUseRuntime(false);
    chooseFfmpegPath('/y/ffmpeg');
    recordFfmpegEvent('failed', 'AAC', '/a.m4a');
    resetFfmpegPath();

    expect(readFfmpegState().useRuntime).toBe(false);
  });

  it('clears the records and resets the path', async () => {
    const { chooseFfmpegPath, recordFfmpegEvent, clearFfmpegRecords, resetFfmpegPath, readFfmpegState } = await loadState();
    chooseFfmpegPath('/x/ffmpeg');
    recordFfmpegEvent('failed', 'AAC', '/a.m4a');
    clearFfmpegRecords();
    expect(readFfmpegState()).toEqual({ path: '/x/ffmpeg', host: false, records: [], useRuntime: true });

    resetFfmpegPath();
    expect(readFfmpegState().path).toBeUndefined();
  });
});
