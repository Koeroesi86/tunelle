import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import type { EnginePlayerEvent } from '@shared/schemas/engine';
import type { Track } from '@shared/types/library';
import EngineAudioComponent from './EngineAudioComponent';

const transport = { set: vi.fn(), playing: vi.fn(), failed: vi.fn(), time: vi.fn() };
const setTransport = (next: unknown) => {
  transport.set(next);
  return { playing: transport.playing, failed: transport.failed, time: transport.time };
};

const track = (path: string) => ({ path }) as Track;
const send = vi.fn();
let hear: (event: EnginePlayerEvent) => void;
const listen = (listener: ((event: EnginePlayerEvent) => void) | undefined) => {
  if (listener) hear = listener;
};

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());

const emit = (event: EnginePlayerEvent) => act(() => hear(event));
const sent = () => send.mock.calls.map(([command]) => command);
const player = () => transport.set.mock.calls[0][0];

const setup = (props: Partial<Parameters<typeof EngineAudioComponent>[0]> = {}) => {
  const all = {
    currentSong: track('/a.flac'),
    isPlaying: true,
    volume: 0.5,
    bitPerfect: false,
    equalizer: [3],
    normalization: 'track' as const,
    upNext: null as Track | null,
    outputDevice: undefined,
    devices: [],
    setOutputDevices: vi.fn(),
    readFormat: vi.fn().mockResolvedValue(undefined),
    trackEnded: vi.fn(),
    stopPlaying: vi.fn(),
    keepPosition: vi.fn(),
    send,
    listen,
    setTransport,
    ...props,
  };
  const view = render(<EngineAudioComponent {...all} />);
  return { ...all, ...view, update: (next: typeof props) => view.rerender(<EngineAudioComponent {...all} {...next} />) };
};

describe('EngineAudioComponent', () => {
  it('loads the track at its volume, a paused one at its position', () => {
    setup({ isPlaying: false, pausedAt: 7 });

    expect(sent()).toEqual([
      { cmd: 'devices' },
      { cmd: 'device' },
      { cmd: 'matchRate', on: false },
      { cmd: 'load', path: '/a.flac', play: false },
      { cmd: 'volume', value: 0.5 },
      { cmd: 'gain', value: 1 },
      { cmd: 'equalizer', bands: expect.arrayContaining([{ type: 'lowshelf', frequency: 70, gain: 3 }]) },
      { cmd: 'seek', seconds: 7 },
    ]);
  });

  it('sends full volume, no gain and a flat equalizer while bit-perfect, and the stored ones after it', async () => {
    const loud = { ...track('/a.flac'), trackGain: -6 } as Track;
    const next = { ...track('/b.flac'), trackGain: -6 } as Track;
    const flatBands = expect.arrayContaining([{ type: 'lowshelf', frequency: 70, gain: 0 }]);
    const { update } = setup({ currentSong: loud, upNext: next, bitPerfect: true });

    expect(sent()).toContainEqual({ cmd: 'volume', value: 1 });
    expect(sent()).toContainEqual({ cmd: 'gain', value: 1 });
    expect(sent()).toContainEqual({ cmd: 'equalizer', bands: flatBands });
    expect(sent()).toContainEqual({ cmd: 'queue', path: '/b.flac', gain: 1 });
    // before the load, so the output is opened with it
    expect(sent().slice(2, 4)).toEqual([
      { cmd: 'matchRate', on: true },
      { cmd: 'load', path: '/a.flac', play: true },
    ]);
    send.mockClear();
    update({ currentSong: loud, upNext: next, bitPerfect: true, volume: 0.2 });
    expect(sent()).toEqual([]);

    update({ currentSong: loud, upNext: next, bitPerfect: false });

    expect(sent()).toContainEqual({ cmd: 'matchRate', on: false });
    expect(sent()).toContainEqual({ cmd: 'volume', value: 0.5 });
    expect(sent()).toContainEqual({ cmd: 'gain', value: 10 ** (-6 / 20) });
    expect(sent()).toContainEqual({ cmd: 'equalizer', bands: expect.arrayContaining([{ type: 'lowshelf', frequency: 70, gain: 3 }]) });
    expect(sent()).toContainEqual({ cmd: 'queue', path: '/b.flac', gain: 10 ** (-6 / 20) });
    send.mockClear();
    update({ currentSong: loud, upNext: next, bitPerfect: true });

    expect(sent()).toContainEqual({ cmd: 'matchRate', on: true });
    expect(sent()).toContainEqual({ cmd: 'volume', value: 1 });
    expect(sent()).toContainEqual({ cmd: 'gain', value: 1 });
    expect(sent()).toContainEqual({ cmd: 'equalizer', bands: flatBands });
    expect(sent()).toContainEqual({ cmd: 'queue', path: '/b.flac', gain: 1 });
  });

  it('sends play, pause, a seek that is one and the volume', () => {
    const { update } = setup();
    send.mockClear();

    player().play();
    player().pause();
    player().seek(30);
    player().seek(30);
    update({ volume: 1 });

    expect(sent()).toEqual([{ cmd: 'play' }, { cmd: 'pause' }, { cmd: 'seek', seconds: 30 }, { cmd: 'volume', value: 1 }]);
    expect(transport.playing.mock.calls).toEqual([[true], [false]]);
  });

  it('tells the position, keeps it once a second and steps on at the end', () => {
    const { keepPosition, trackEnded } = setup();

    emit({ event: 'position', seconds: 1.2 });
    emit({ event: 'position', seconds: 1.4 });
    emit({ event: 'ended' });

    expect(transport.time).toHaveBeenLastCalledWith(1.4);
    expect(keepPosition).toHaveBeenCalledExactlyOnceWith(1.2);
    expect(trackEnded).toHaveBeenCalledOnce();
  });

  it('passes over a file that does not load, and stops after too many', () => {
    const { trackEnded, stopPlaying } = setup();

    emit({ event: 'loadFailed', path: '/other.flac' });
    Array.from({ length: 11 }, () => emit({ event: 'loadFailed', path: '/a.flac' }));

    expect(trackEnded).toHaveBeenCalledTimes(10);
    expect(stopPlaying).toHaveBeenCalledOnce();
  });

  it('loads a track whose read failed once more where it was, and passes over it when that fails too', () => {
    const { trackEnded } = setup();
    const loads = () => sent().filter(({ cmd }) => cmd === 'load').length;
    emit({ event: 'position', seconds: 12 });
    send.mockClear();

    emit({ event: 'readFailed', path: '/other.flac' });
    emit({ event: 'readFailed', path: '/a.flac' });
    expect(loads()).toBe(1);
    expect(sent()).toContainEqual({ cmd: 'seek', seconds: 12 });
    expect(trackEnded).not.toHaveBeenCalled();

    emit({ event: 'readFailed', path: '/a.flac' });
    expect(loads()).toBe(1);
    expect(trackEnded).toHaveBeenCalledOnce();
  });

  it('gives each play of a track its own second load', () => {
    const { trackEnded } = setup();

    emit({ event: 'readFailed', path: '/a.flac' });
    emit({ event: 'ended' });
    emit({ event: 'readFailed', path: '/a.flac' });

    expect(trackEnded).toHaveBeenCalledOnce();
  });

  it('stops when the engine exits, and loads again where it was on the next play', () => {
    const { stopPlaying, update } = setup();
    emit({ event: 'position', seconds: 12 });

    emit({ event: 'exited' });
    update({ isPlaying: false });
    send.mockClear();
    update({ isPlaying: true });

    expect(stopPlaying).toHaveBeenCalledOnce();
    expect(sent()).toContainEqual({ cmd: 'seek', seconds: 12 });
  });

  it('asks a station that stops again, with a growing pause, until it is paused', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const station = track('radio:96062a9b-0601-11e8-ae97-52543be04c81');
    const { trackEnded, stopPlaying, update } = setup({ currentSong: station });
    const loads = () => sent().filter(({ cmd }) => cmd === 'load').length;
    send.mockClear();

    emit({ event: 'ended' });
    act(() => vi.advanceTimersByTime(1000));
    expect(loads()).toBe(1);

    emit({ event: 'loadFailed', path: station.path });
    act(() => vi.advanceTimersByTime(1999));
    expect(loads()).toBe(1);
    act(() => vi.advanceTimersByTime(1));
    expect(loads()).toBe(2);

    emit({ event: 'position', seconds: 1 });
    vi.setSystemTime(Date.now() + 20_000);
    emit({ event: 'error', message: `cannot load ${station.path}: no header` });
    act(() => vi.advanceTimersByTime(1000));
    expect(loads()).toBe(3);

    emit({ event: 'ended' });
    update({ isPlaying: false });
    act(() => vi.advanceTimersByTime(60_000));
    expect(loads()).toBe(3);
    expect(trackEnded).not.toHaveBeenCalled();
    expect(stopPlaying).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('gives the bars the bins of the engine, asking for the next at most once a frame', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    setup();
    send.mockClear();
    const { analyser } = player();
    const bins = new Uint8Array(analyser.frequencyBinCount);

    analyser.getByteFrequencyData(bins);
    emit({ event: 'spectrum', bins: [7, 8] });
    analyser.getByteFrequencyData(bins);

    expect(Array.from(bins.slice(0, 3))).toEqual([7, 8, 0]);
    expect(sent()).toEqual([{ cmd: 'spectrum' }]);
    vi.setSystemTime(Date.now() + 40);
    analyser.getByteFrequencyData(bins);
    expect(sent()).toHaveLength(2);
    vi.useRealTimers();
  });

  const dac = { id: 'hw:1', label: 'USB DAC' };

  it('keeps the devices of the engine, and plays on the saved one once it is there, found by its name', () => {
    const { setOutputDevices, update } = setup({ outputDevice: { id: 'old', label: 'USB DAC' } });
    emit({ event: 'devices', devices: [dac] });
    send.mockClear();

    update({ devices: [dac] });
    update({ devices: [{ ...dac }] });
    update({ devices: [{ id: 'hw:0', label: 'Speakers' }] });

    expect(setOutputDevices).toHaveBeenCalledExactlyOnceWith([dac]);
    expect(sent()).toEqual([{ cmd: 'device', id: 'hw:1' }, { cmd: 'device' }]);
  });

  it('sends the system default once the list arrives, also with nothing to load', () => {
    const { update } = setup({ currentSong: null });
    expect(sent()).toEqual([{ cmd: 'devices' }, { cmd: 'stop' }]);
    send.mockClear();

    update({ currentSong: null, devices: [dac] });

    expect(sent()).toEqual([{ cmd: 'device' }]);
  });

  it('does not choose the default while the saved device waits for the list', () => {
    const { update } = setup({ outputDevice: dac });
    expect(sent().map(({ cmd }) => cmd)).not.toContain('device');
    send.mockClear();

    update({ outputDevice: dac, devices: [dac] });

    expect(sent()).toEqual([{ cmd: 'device', id: 'hw:1' }]);
  });

  it('sends the system default again to an engine that was started anew', () => {
    const { update } = setup();
    emit({ event: 'exited' });
    update({ isPlaying: false });
    send.mockClear();

    update({ isPlaying: true });

    expect(sent()[0]).toEqual({ cmd: 'device' });
  });

  it('stops on a failed output, says it, and loads again where it was on the next play', () => {
    const notification = vi.fn();
    vi.stubGlobal('Notification', notification);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { stopPlaying, trackEnded, update } = setup();
    emit({ event: 'position', seconds: 12 });

    emit({ event: 'playbackFailed', message: 'cannot write: busy' });
    update({ isPlaying: false });
    send.mockClear();
    update({ isPlaying: true });

    expect(stopPlaying).toHaveBeenCalledOnce();
    expect(trackEnded).not.toHaveBeenCalled();
    expect(transport.failed).toHaveBeenCalledOnce();
    expect(notification).toHaveBeenCalledExactlyOnceWith('Playback stopped', { body: 'cannot write: busy' });
    expect(console.warn).toHaveBeenCalledWith('engine:', 'cannot write: busy');
    expect(sent()).toContainEqual({ cmd: 'load', path: '/a.flac', play: true });
    expect(sent()).toContainEqual({ cmd: 'seek', seconds: 12 });
  });

  it('starts the track that took over from its start when the output fails on it', () => {
    vi.stubGlobal('Notification', vi.fn());
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { update } = setup({ upNext: track('/b.flac') });
    emit({ event: 'position', seconds: 200 });

    emit({ event: 'advanced', path: '/b.flac' });
    emit({ event: 'playbackFailed', message: 'cannot open the device: busy' });
    update({ currentSong: track('/b.flac'), isPlaying: false });
    send.mockClear();
    update({ currentSong: track('/b.flac'), isPlaying: true });

    expect(sent()).toContainEqual({ cmd: 'load', path: '/b.flac', play: true });
    expect(sent().map(({ cmd }) => cmd)).not.toContain('seek');
  });

  it('does not reconnect a station after the output failed', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.stubGlobal('Notification', vi.fn());
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { stopPlaying } = setup({ currentSong: track('radio:96062a9b-0601-11e8-ae97-52543be04c81') });
    emit({ event: 'ended' });
    send.mockClear();

    emit({ event: 'playbackFailed', message: 'cannot open the device: busy' });
    act(() => vi.advanceTimersByTime(60_000));

    expect(sent()).toEqual([]);
    expect(stopPlaying).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('passes over a file whose header can not be loaded', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { trackEnded } = setup();

    emit({ event: 'error', message: 'cannot load /other.flac: no header' });
    emit({ event: 'error', message: 'cannot load /a.flac: no header' });

    expect(trackEnded).toHaveBeenCalledOnce();
    expect(transport.failed).toHaveBeenCalledOnce();
  });

  it('asks for the list when the device is gone, and stops', () => {
    const { stopPlaying } = setup();
    send.mockClear();

    emit({ event: 'deviceLost' });

    expect(sent()).toEqual([{ cmd: 'devices' }]);
    expect(stopPlaying).toHaveBeenCalledOnce();
  });

  it('chooses the device again in an engine that was started anew, before the load', () => {
    const { update } = setup({ outputDevice: dac, devices: [dac] });
    emit({ event: 'exited' });
    update({ isPlaying: false });
    send.mockClear();

    update({ isPlaying: true });

    expect(sent().slice(0, 3)).toEqual([
      { cmd: 'device', id: 'hw:1' },
      { cmd: 'matchRate', on: false },
      { cmd: 'load', path: '/a.flac', play: true },
    ]);
  });

  it('connects to a station only to play it, and lets go of it on a pause', () => {
    const station = track('radio:96062a9b-0601-11e8-ae97-52543be04c81');
    const { update } = setup({ currentSong: station, isPlaying: false });
    expect(sent()).toEqual([{ cmd: 'devices' }, { cmd: 'stop' }]);

    update({ isPlaying: true });
    update({ isPlaying: false });

    expect(sent().map(({ cmd }) => cmd)).toEqual(['devices', 'stop', 'device', 'matchRate', 'load', 'volume', 'gain', 'equalizer', 'stop']);
  });

  it('sends the gain of the loudness and the equalizer as they change', async () => {
    const readFormat = vi.fn().mockResolvedValue({ trackGain: -6 });
    const { update } = setup({ readFormat });
    await act(async () => undefined);

    update({ equalizer: [1] });

    expect(sent()).toContainEqual({ cmd: 'gain', value: 10 ** (-6 / 20) });
    expect(sent().at(-1)).toMatchObject({ cmd: 'equalizer', bands: expect.arrayContaining([{ type: 'lowshelf', frequency: 70, gain: 1 }]) });
  });

  it('queues the next track, and neither loads nor rewinds it once it has taken over', () => {
    const { update, trackEnded } = setup({ upNext: track('/b.flac') });
    expect(sent()).toContainEqual({ cmd: 'queue', path: '/b.flac', gain: 1 });

    emit({ event: 'advanced', path: '/b.flac' });
    emit({ event: 'position', seconds: 0.4 });
    send.mockClear();
    player().seek(0);
    update({ currentSong: track('/b.flac'), upNext: track('/c.flac') });

    expect(trackEnded).toHaveBeenCalledOnce();
    expect(sent()).toEqual([{ cmd: 'queue', path: '/c.flac', gain: 1 }]);
  });

  it('queues a station only while the track plays and has 4 s or less left, and lets go of it on a pause or a seek back', () => {
    const station = track('radio:96062a9b-0601-11e8-ae97-52543be04c81');
    const { update } = setup({ currentSong: { ...track('/a.flac'), duration: 60 } as Track, upNext: station });
    emit({ event: 'position', seconds: 40 });
    expect(sent().filter(({ cmd }) => cmd === 'queue')).toEqual([]);

    emit({ event: 'position', seconds: 54 });
    expect(sent().filter(({ cmd }) => cmd === 'queue')).toEqual([]);

    emit({ event: 'position', seconds: 56 });
    emit({ event: 'position', seconds: 56.25 });
    expect(sent().filter(({ cmd }) => cmd === 'queue')).toEqual([{ cmd: 'queue', path: station.path, gain: 1 }]);

    send.mockClear();
    update({ isPlaying: false });
    expect(sent()).toEqual([{ cmd: 'unqueue' }]);

    send.mockClear();
    update({ isPlaying: true });
    emit({ event: 'position', seconds: 10 });
    expect(sent().map(({ cmd }) => cmd)).toEqual(['queue', 'unqueue']);
  });

  it('drops the queue when nothing follows', () => {
    const { update } = setup({ upNext: track('/b.flac') });
    send.mockClear();

    update({ upNext: null });

    expect(sent()).toEqual([{ cmd: 'unqueue' }]);
  });

  it('gives play and pause back when it goes', () => {
    const { unmount } = setup();

    unmount();

    expect(transport.set).toHaveBeenLastCalledWith(undefined);
    expect(sent().at(-1)).toEqual({ cmd: 'stop' });
  });
});
