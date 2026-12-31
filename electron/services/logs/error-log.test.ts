import { EventEmitter } from 'events';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryFs as memory } from '../../test-memory-fs';
import { startErrorLog } from './error-log';

const { app } = vi.hoisted(() => ({ app: { on: vi.fn() } }));

vi.mock('electron', () => ({ app }));
vi.mock('fs', async () => (await import('../../test-memory-fs')).memoryFs.sync);

const folder = join('/data', 'logs');
const fileOf = (day: string) => join(folder, `errors-${day}.log`);
const read = (day: string) => String(memory.sync.readFileSync(fileOf(day), 'utf8'));
const listenerOf = (emitter: ReturnType<typeof vi.fn>, name: string) => emitter.mock.calls.find(([event]) => event === name)?.[1];
const openPage = () => {
  const contents = new EventEmitter();
  listenerOf(app.on, 'web-contents-created')(undefined, contents);

  return contents;
};

describe('startErrorLog', () => {
  const { error, warn } = console;
  const processOn = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-31T10:00:00Z'));
    memory.reset();
    console.error = vi.fn();
    console.warn = vi.fn();
    vi.spyOn(process, 'on').mockImplementation((event, listener) => {
      processOn(event, listener);

      return process;
    });
    startErrorLog('/data');
  });

  afterEach(() => {
    console.error = error;
    console.warn = warn;
    app.on.mockReset();
    processOn.mockReset();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('keeps the errors and warnings of the main process', () => {
    console.error('Scan failed', new Error('no drive'));
    console.warn('No answer');

    expect(read('2026-12-31')).toContain('2026-12-31T10:00:00.000Z [main] error: Scan failed Error: no drive');
    expect(read('2026-12-31')).toContain('[main] warn: No answer\n');
  });

  it('keeps uncaught exceptions, unhandled rejections and processes that are gone', () => {
    listenerOf(processOn, 'uncaughtExceptionMonitor')(new Error('thrown'));
    listenerOf(processOn, 'unhandledRejection')('rejected');
    listenerOf(app.on, 'child-process-gone')(undefined, { type: 'Utility', name: 'reader', reason: 'crashed', exitCode: 5 });
    listenerOf(app.on, 'child-process-gone')(undefined, { type: 'Utility', reason: 'clean-exit', exitCode: 0 });

    expect(read('2026-12-31')).toContain('[main] uncaught: Error: thrown');
    expect(read('2026-12-31')).toContain('Unhandled rejection rejected');
    expect(read('2026-12-31')).toContain('The Utility process reader is gone: crashed (5)');
    expect(read('2026-12-31').match(/is gone/g)).toHaveLength(1);
  });

  it('keeps the errors and warnings of a page, not its other messages', () => {
    const page = openPage();
    page.emit('console-message', { level: 'info', message: 'hello', sourceId: 'app.js', lineNumber: 1 });
    page.emit('console-message', { level: 'error', message: 'Uncaught Error: boom', sourceId: 'app.js', lineNumber: 2 });
    page.emit('preload-error', undefined, 'preload.js', new Error('bad preload'));

    expect(read('2026-12-31')).toContain('[page] error: Uncaught Error: boom (app.js:2)');
    expect(read('2026-12-31')).toContain('The preload preload.js failed Error: bad preload');
    expect(read('2026-12-31')).not.toContain('hello');
  });

  it('keeps no tokens or passwords', () => {
    console.error('http://me:hunter2@host/a?X-Plex-Token=abc&api_key=def', { password: 'ghi' });

    expect(read('2026-12-31')).toContain("http://***@host/a?X-Plex-Token=***&api_key=*** { password: '***' }");
  });

  it('removes the files older than three days when a new day starts', () => {
    memory.sync.mkdirSync(folder);
    ['2026-12-27', '2026-12-28', '2026-12-29'].forEach((day) => memory.sync.appendFileSync(fileOf(day), 'old'));
    memory.sync.appendFileSync(join(folder, 'other.txt'), 'mine');
    console.error('today');

    expect(memory.sync.readdirSync(folder).sort()).toEqual(['errors-2026-12-29.log', 'errors-2026-12-31.log', 'other.txt']);
  });

  it('stops writing to a file that is full', () => {
    memory.sync.mkdirSync(folder);
    memory.sync.appendFileSync(fileOf('2026-12-31'), 'x'.repeat(2 * 1024 * 1024));
    console.error('one more');

    expect(read('2026-12-31')).not.toContain('one more');
  });

  it('goes on when the file cannot be written', () => {
    vi.spyOn(memory.sync, 'appendFileSync').mockImplementation(() => {
      throw new Error('disk full');
    });

    expect(() => console.error('lost')).not.toThrow();
  });
});
