import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineEvent } from '@shared/schemas/engine';
import { findServableTrack } from '../../protocols/serve-track';
import { fakeDatabase } from '../../test-fake-database';
import { createEnginePlayer } from './engine-player';
import { loadSourceTrack } from './load-source-track';
import { loadStation } from './load-station';
import { loadTrack } from './load-track';

vi.mock('../../protocols/serve-track');
vi.mock('./load-source-track');
vi.mock('./load-station');
vi.mock('./load-track');
vi.mock('electron');

const track = { path: '/music/song.flac', codec: 'FLAC', bitDepth: 16 };
const uuid = '96062a9b-0601-11e8-ae97-52543be04c81';
const deps = {
  database: fakeDatabase(),
  sources: { playerOf: vi.fn() },
  radio: { resolveStream: vi.fn(), onTitle: vi.fn(), onSampleRate: vi.fn(), onFailure: vi.fn() },
};

const setup = () => {
  const listeners: ((event: EngineEvent) => void)[] = [];
  const engine = {
    send: vi.fn(),
    sendData: vi.fn(),
    onEvent: (added: (event: EngineEvent) => void) => {
      listeners.push(added);
      return () => undefined;
    },
    exited: Promise.resolve(0),
    close: vi.fn(),
  };
  const heard = vi.fn();
  const player = createEnginePlayer(engine, deps, heard);
  const sent = () => engine.send.mock.calls.map(([{ cmd }]) => cmd);
  const emit = (event: EngineEvent) => listeners.forEach((listener) => listener(event));
  return { engine, heard, player, sent, emit };
};

const signalOf = (call: number) => vi.mocked(loadTrack).mock.calls[call][2];

describe('createEnginePlayer', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(findServableTrack).mockResolvedValue(track);
    vi.mocked(loadTrack).mockResolvedValue(true);
  });

  it('plays a track once it is loaded, also when play came while it was loading', async () => {
    const { player, sent } = setup();

    const loaded = player.load(track.path, false);
    player.play();
    expect(sent()).toEqual(['stop']);
    await expect(loaded).resolves.toBe(true);
    expect(sent()).toEqual(['stop', 'play']);
  });

  it('asks the engine to play only a track that it holds', async () => {
    const { player, sent } = setup();

    player.play();
    expect(sent()).toEqual([]);

    await player.load(track.path, false);
    player.play();
    player.stop();
    player.play();
    expect(sent()).toEqual(['stop', 'play', 'stop']);
  });

  it('does not start a track whose output failed while it was loading', async () => {
    const { player, sent, emit } = setup();

    const loaded = player.load(track.path, true);
    emit({ event: 'playbackFailed', message: 'cannot open the device: busy' });
    await loaded;

    expect(sent()).toEqual(['stop']);
  });

  it('ends a load that another one replaces', async () => {
    const { player, sent } = setup();

    const first = player.load(track.path, true);
    const second = player.load(track.path, false);

    await expect(first).resolves.toBeUndefined();
    await expect(second).resolves.toBe(true);
    expect(sent()).toEqual(['stop', 'stop']);
  });

  it('takes a station and a track of a server their own way', async () => {
    const { player } = setup();

    await player.load(`radio:${uuid}`, true);
    await player.load('subsonic:96062a9b-0601-11e8-ae97-52543be04c81:1', false);

    expect(loadStation).toHaveBeenCalledWith(expect.anything(), uuid, expect.anything(), deps.radio, undefined);
    expect(vi.mocked(loadSourceTrack).mock.calls.map(([, path]) => path)).toEqual(['subsonic:96062a9b-0601-11e8-ae97-52543be04c81:1']);
    expect(loadTrack).not.toHaveBeenCalled();
  });

  it('loads nothing for a path that is not of the library', async () => {
    vi.mocked(findServableTrack).mockResolvedValue(undefined);

    await expect(setup().player.load('/etc/passwd', true)).resolves.toBe(false);
    expect(loadTrack).not.toHaveBeenCalled();
  });

  it('queues behind the current track, and keeps its feed once it has taken over', async () => {
    const { player, emit, heard } = setup();
    const first = player.load(track.path, true);
    const following = player.queue(track.path, 0.5);
    await Promise.all([first, following]);

    expect(vi.mocked(loadTrack).mock.calls[1][4]).toEqual({ gain: 0.5 });
    emit({ event: 'need', id: 1, offset: 0, bytes: 1 });
    emit({ event: 'advanced', path: track.path });

    expect([signalOf(0).aborted, signalOf(1).aborted]).toEqual([true, false]);
    expect(heard.mock.calls).toEqual([[{ event: 'advanced', path: track.path }]]);
  });

  it('tells the page of a current track that could not be read, and only drops a queued one', async () => {
    const { player, emit, heard, sent } = setup();
    await player.load(track.path, true);
    await player.queue(track.path, 1);
    const [current, queued] = vi.mocked(loadTrack).mock.calls.map((call) => call[3]);

    queued();
    expect(sent().slice(-1)).toEqual(['unqueue']);
    expect(heard).not.toHaveBeenCalled();
    current();
    expect(heard).toHaveBeenCalledWith({ event: 'readFailed', path: track.path });

    await player.queue(track.path, 1);
    heard.mockClear();
    emit({ event: 'advanced', path: track.path });
    vi.mocked(loadTrack).mock.calls[2][3]();
    expect(heard).toHaveBeenLastCalledWith({ event: 'readFailed', path: track.path });
  });

  it('queues a station with its gain, and drops what was queued', async () => {
    const { player, sent } = setup();

    await player.queue(`radio:${uuid}`, 0.5);
    await player.queue(track.path, 1);
    player.unqueue();

    expect(loadStation).toHaveBeenCalledWith(expect.anything(), uuid, expect.anything(), deps.radio, { gain: 0.5 });
    expect(signalOf(0).aborted).toBe(true);
    expect(sent()).toEqual(['unqueue', 'unqueue', 'unqueue']);
  });

  it('passes on the other commands, and ends every load when it closes', async () => {
    const { player, engine, sent } = setup();
    await player.load(track.path, false);
    player.control({ cmd: 'seek', seconds: 2 });
    player.pause();
    player.close();

    expect(sent()).toEqual(['stop', 'seek', 'pause', 'stop']);
    expect(signalOf(0).aborted).toBe(true);
    expect(engine.close).toHaveBeenCalled();
  });

  it('seeks once the track is loaded, where the seek came while it was loading', async () => {
    const { player, sent } = setup();
    const load = player.load(track.path, true);
    player.control({ cmd: 'seek', seconds: 2 });
    await load;

    expect(sent()).toEqual(['stop', 'seek', 'play']);
  });
});
