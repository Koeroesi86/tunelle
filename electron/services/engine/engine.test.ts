import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter, PassThrough } from 'stream';
import { spawn } from 'child_process';
import { existsSync } from 'fs';
import { logError } from '../../utils/log-error';
import { getEngineArguments, startEngine } from './engine';

vi.mock('child_process');
vi.mock('fs');
vi.mock('../../utils/log-error');

const fakeChild = () => {
  const stdin = new PassThrough();
  const written: string[] = [];
  stdin.on('data', (chunk: Buffer) => written.push(chunk.toString()));
  const child = Object.assign(new EventEmitter(), { stdin, stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
  vi.mocked(spawn).mockReturnValue(Object.assign(child));
  return { child, written };
};

describe('getEngineArguments', () => {
  it.each([
    [true, []],
    [false, ['--engine-missing']],
  ])('looks for the binary: there %s gives %j', (there, expected) => {
    vi.stubEnv('TUNELLE_ENGINE', '/engine/tunelle-engine');
    vi.stubEnv('FLATPAK_ID', '');
    vi.mocked(existsSync).mockReturnValue(there);

    expect(getEngineArguments()).toEqual(expected);
    expect(existsSync).toHaveBeenLastCalledWith('/engine/tunelle-engine');
  });

  it('adds --flatpak in a Flatpak sandbox', () => {
    vi.stubEnv('TUNELLE_ENGINE', '/engine/tunelle-engine');
    vi.stubEnv('FLATPAK_ID', 'io.github.koeroesi86.Tunelle');
    vi.mocked(existsSync).mockReturnValue(true);

    expect(getEngineArguments()).toEqual(['--flatpak']);
  });
});

describe('startEngine', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('TUNELLE_ENGINE', '/engine/tunelle-engine');
    vi.stubEnv('TUNELLE_ENGINE_OUTPUT', 'file:/tmp/out.pcm');
    vi.stubEnv('TUNELLE_ENGINE_REALTIME', '');
  });

  it('plays to the default device without an output of its own', () => {
    vi.stubEnv('TUNELLE_ENGINE_OUTPUT', undefined);
    fakeChild();
    startEngine();

    expect(vi.mocked(spawn).mock.calls[0][1]).toEqual(['--output', 'device']);
  });

  it('starts the binary with the output', () => {
    fakeChild();
    startEngine();
    expect(spawn).toHaveBeenCalledWith(
      '/engine/tunelle-engine',
      ['--output', 'file:/tmp/out.pcm'],
      expect.objectContaining({ stdio: ['pipe', 'pipe', 'pipe'] })
    );
  });

  it('asks the sound server for a buffer that a busy machine can fill', () => {
    vi.stubEnv('PULSE_LATENCY_MSEC', undefined);
    fakeChild();
    startEngine();
    expect(vi.mocked(spawn).mock.calls[0][2]?.env?.PULSE_LATENCY_MSEC).toBe('100');
  });

  it('keeps a buffer that the user asked for', () => {
    vi.stubEnv('PULSE_LATENCY_MSEC', '250');
    fakeChild();
    startEngine();
    expect(vi.mocked(spawn).mock.calls[0][2]?.env?.PULSE_LATENCY_MSEC).toBe('250');
  });

  it('asks for the real time when the variable says so', () => {
    vi.stubEnv('TUNELLE_ENGINE_REALTIME', '1');
    fakeChild();
    startEngine();
    expect(vi.mocked(spawn).mock.calls[0][1]).toEqual(['--output', 'file:/tmp/out.pcm', '--realtime']);
  });

  it('writes a command as a line and refuses one that is not valid', () => {
    const { written } = fakeChild();
    const engine = startEngine();
    engine.send({ cmd: 'seek', seconds: 2 });
    expect(written).toEqual(['{"cmd":"seek","seconds":2}\n']);
    expect(() => engine.send({ cmd: 'volume', value: 3 })).toThrow();
  });

  it('writes the line of the data and then the bytes', () => {
    const { written } = fakeChild();
    startEngine().sendData(1, 44, Buffer.from('ab'));
    expect(written).toEqual(['{"cmd":"data","id":1,"offset":44,"length":2}\n', 'ab']);
  });

  it('gives the events that are valid and logs the rest', () => {
    const { child } = fakeChild();
    const heard = vi.fn();
    startEngine().onEvent(heard);
    child.stdout.write('{"event":"position","seconds":1.5}\n{"event":"nonsense"}\nnot json\n');
    return vi.waitFor(() => {
      expect(heard).toHaveBeenCalledExactlyOnceWith({ event: 'position', seconds: 1.5 });
      expect(logError).toHaveBeenCalledTimes(2);
    });
  });

  it('stops giving events to a listener that left', () => {
    const { child } = fakeChild();
    const heard = vi.fn();
    const stop = startEngine().onEvent(heard);
    stop();
    child.stdout.write('{"event":"ended"}\n');
    return vi.waitFor(() => expect(heard).not.toHaveBeenCalled());
  });

  it('settles with the exit code and with null when it can not start', async () => {
    const first = fakeChild();
    const engine = startEngine();
    first.child.emit('exit', 3);
    await expect(engine.exited).resolves.toBe(3);
    const second = fakeChild();
    const failed = startEngine();
    second.child.emit('error', new Error('ENOENT'));
    await expect(failed.exited).resolves.toBeNull();
    expect(logError).toHaveBeenCalled();
  });

  describe('the format of a device that the engine changed', () => {
    const format = { sampleRate: 44100, formatId: 1, formatFlags: 12, bytesPerPacket: 6, framesPerPacket: 1, bytesPerFrame: 6, channels: 2, bits: 24 };
    const changed = JSON.stringify({ event: 'deviceFormat', device: 'uid-1', format });

    const run = async (lines: string[]) => {
      const { child } = fakeChild();
      const engine = startEngine();
      const heard = vi.fn();
      engine.onEvent(heard);
      lines.forEach((line) => child.stdout.write(`${line}\n`));
      await new Promise((resolve) => setImmediate(resolve));
      vi.mocked(spawn).mockClear();
      child.emit('exit', null);
      await engine.exited;
      return heard;
    };

    it('is written back by a run of the engine when it ends without having done it, and is not heard by the player', async () => {
      const heard = await run([changed]);

      expect(spawn).toHaveBeenCalledWith('/engine/tunelle-engine', ['--restore-format', 'uid-1', JSON.stringify(format)], expect.anything());
      expect(heard).not.toHaveBeenCalled();
    });

    it('is left as it is when the engine says that it has put it back', async () => {
      await run([changed, '{"event":"deviceRestored"}']);

      expect(spawn).not.toHaveBeenCalled();
    });

    it('is not asked for when no device was changed', async () => {
      await run(['{"event":"ended"}']);

      expect(spawn).not.toHaveBeenCalled();
    });
  });

  it('quits, and kills the process that does not', () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const { child, written } = fakeChild();
    startEngine().close();
    expect(written).toEqual(['{"cmd":"quit"}\n']);
    vi.advanceTimersByTime(2000);
    expect(child.kill).toHaveBeenCalled();
    vi.useRealTimers();
  });
});
