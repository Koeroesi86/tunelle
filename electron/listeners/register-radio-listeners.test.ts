import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { IpcMainEvent } from 'electron';
import type { ListenerContext } from './listener-context';
import registerRadioListeners from './register-radio-listeners';
import { toRadioQuery } from '../services/radio/radio-browser';
import { createStationProbe } from '../services/radio/probe-stations';

type Listener = (event: IpcMainEvent, payload?: unknown) => void;

const listeners = new Map<string, Listener>();
const probe = vi.fn<ReturnType<typeof createStationProbe>>(async () => undefined);

vi.mock('../services/radio/probe-stations', () => ({ createStationProbe: () => probe }));

vi.mock('electron', () => ({
  ipcMain: { on: (channel: string, listener: Listener) => listeners.set(channel, listener) },
}));

describe('registerRadioListeners when the directory does not answer', () => {
  const event = { sender: { send: vi.fn() } } as unknown as IpcMainEvent;
  const failure = new TypeError('fetch failed', { cause: new Error('read ECONNRESET') });
  const getOptions = vi.fn();
  const getTags = vi.fn();
  let warn: MockInstance<typeof console.warn>;

  beforeEach(() => {
    listeners.clear();
    getOptions.mockReset().mockRejectedValue(failure);
    getTags.mockReset().mockRejectedValue(failure);
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    registerRadioListeners({ radio: { getOptions, getTags } } as unknown as ListenerContext);
  });

  afterEach(() => warn.mockRestore());

  it('says in one line which list is missing and why, instead of dumping the error', async () => {
    listeners.get('RADIO_OPTIONS')?.(event);
    listeners.get('RADIO_TAGS')?.(event);

    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(4));
    expect(warn.mock.calls.map(([line]) => line)).toEqual(
      expect.arrayContaining([
        'The radio directory did not answer for the list of countries: fetch failed: read ECONNRESET',
        'The radio directory did not answer for the list of languages: fetch failed: read ECONNRESET',
        'The radio directory did not answer for the list of codecs: fetch failed: read ECONNRESET',
        'The radio directory did not answer for the tags: fetch failed: read ECONNRESET',
      ])
    );
  });
});

describe('registerRadioListeners', () => {
  const send = vi.fn();
  const event = { sender: { send } } as unknown as IpcMainEvent;
  const searchStations = vi.fn();
  const getOptions = vi.fn();
  const getTags = vi.fn();
  const getStreamAddress = vi.fn((uuid: string) => (uuid === 'abc-1' ? 'http://station.example' : undefined));
  const query = toRadioQuery({ name: 'jazz' });

  beforeEach(() => {
    listeners.clear();
    vi.clearAllMocks();
    registerRadioListeners({ radio: { searchStations, getOptions, getTags, getStreamAddress } } as unknown as ListenerContext);
  });

  it('answers a search with the stations, whether there are more, and the query they are for', async () => {
    searchStations.mockResolvedValue({ stations: [{ uuid: 'abc-1' }], hasMore: true });

    listeners.get('RADIO_SEARCH')?.(event, { name: 'jazz' });

    await vi.waitFor(() => expect(send).toHaveBeenCalledWith('RADIO_STATIONS', { query, stations: [{ uuid: 'abc-1' }], hasMore: true }));
    expect(searchStations).toHaveBeenCalledWith(query);
  });

  it('probes the stations that have a stream address, until another search but not a next page', async () => {
    searchStations.mockResolvedValue({ stations: [{ uuid: 'abc-1' }, { uuid: 'abc-2' }], hasMore: true });
    const search = async (payload: object, times: number) => {
      listeners.get('RADIO_SEARCH')?.(event, payload);
      await vi.waitFor(() => expect(probe).toHaveBeenCalledTimes(times));
    };

    await search({ name: 'jazz' }, 1);
    const [addresses, signal, report] = probe.mock.calls[0];
    expect(addresses).toEqual([['abc-1', 'http://station.example']]);
    report({ reachable: ['abc-1'], unreachable: [] });
    expect(send).toHaveBeenCalledWith('RADIO_PROBED', { reachable: ['abc-1'], unreachable: [] });

    await search({ name: 'jazz', offset: 60 }, 2);
    expect(signal.aborted).toBe(false);
    await search({ name: 'rock' }, 3);
    expect(signal.aborted).toBe(true);
  });

  it('answers a search that failed with the error and no stations', async () => {
    searchStations.mockRejectedValue(new Error('timed out'));

    listeners.get('RADIO_SEARCH')?.(event, { name: 'jazz' });

    await vi.waitFor(() => expect(send).toHaveBeenCalledWith('RADIO_STATIONS', { query, stations: [], error: 'timed out' }));
  });

  it('sends each list of filter options on its own, also when another one fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    getOptions.mockImplementation((kind: string) => (kind === 'languages' ? Promise.reject(new Error('down')) : Promise.resolve([kind])));

    listeners.get('RADIO_OPTIONS')?.(event);

    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls).toEqual([
      ['RADIO_OPTIONS_LOADED', { kind: 'countries', options: ['countries'] }],
      ['RADIO_OPTIONS_LOADED', { kind: 'codecs', options: ['codecs'] }],
    ]);
    vi.mocked(console.warn).mockRestore();
  });

  it('sends the tags', async () => {
    getTags.mockResolvedValue(['jazz']);

    listeners.get('RADIO_TAGS')?.(event);

    await vi.waitFor(() => expect(send).toHaveBeenCalledWith('RADIO_TAGS_LOADED', { tags: ['jazz'] }));
  });
});
