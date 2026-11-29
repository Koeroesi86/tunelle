import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyMiddleware, createStore } from 'redux';
import type { Album, AlbumSummary, Track } from '@shared/types/library';
import { fetchAlbum } from '../../services/library-api';
import reducers from '../reducers';
import type { AppAction } from '../types';
import middleware from './middleware';

vi.mock('../../services/library-api', () => ({ fetchAlbum: vi.fn() }));

const summary = (id: string): AlbumSummary => ({
  id,
  title: id,
  path: `archive:${id}`,
  artist: 'Bach',
  cover: null,
  duration: null,
  year: '',
  trackCount: 1,
});
const [first, second] = [summary('first'), summary('second')];
const answerOf = ({ trackCount: _trackCount, ...album }: AlbumSummary, paths = [`${album.path}:1`]): Album => ({
  ...album,
  tracks: paths.map((path) => ({ path }) as Track),
});

/** Every request waits until the test answers it */
const requests = () => {
  const waiting = new Map<string, { answer: (album: Album) => void; fail: (error: Error) => void }>();
  vi.mocked(fetchAlbum).mockImplementation(({ path }) => new Promise((answer, fail) => void waiting.set(path, { answer, fail })));
  const settle = () => new Promise((resolve) => setTimeout(resolve));

  return {
    answer: async (album: AlbumSummary, paths?: string[]) => {
      waiting.get(album.path)?.answer(answerOf(album, paths));
      await settle();
    },
    fail: async (album: AlbumSummary) => {
      waiting.get(album.path)?.fail(new Error('gone'));
      await settle();
    },
  };
};

const createTestStore = () => {
  const store = createStore(reducers, applyMiddleware(middleware));
  const play = (album: AlbumSummary) => store.dispatch({ type: 'PLAY_SOURCE_ALBUM', payload: { album } });
  const ui = () => store.getState().uiState;
  const queue = () => ui().nowPlaying.map(({ path }) => path);
  return { store, play, ui, queue };
};

describe('playing an album of a server', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('awaits the album until its tracks arrive, and plays them without opening the page', async () => {
    const server = requests();
    const { play, ui, queue } = createTestStore();

    play(first);
    expect(ui().awaitedAlbum).toBe(first.path);

    await server.answer(first);
    expect(queue()).toEqual(['archive:first:1']);
    expect(ui().awaitedAlbum).toBeUndefined();
    expect(ui().selectedAlbum).toBeNull();
  });

  it('asks once for an album that is pressed again while it is awaited', () => {
    requests();
    const { play } = createTestStore();

    play(first);
    play(first);

    expect(fetchAlbum).toHaveBeenCalledTimes(1);
  });

  it('plays only the album that was pressed last, whichever answers first', async () => {
    const server = requests();
    const { play, ui, queue } = createTestStore();

    play(first);
    play(second);
    await server.answer(first);
    expect(queue()).toEqual([]);
    expect(ui().awaitedAlbum).toBe(second.path);

    await server.answer(second);
    expect(queue()).toEqual(['archive:second:1']);
  });

  it.each<AppAction>([
    { type: 'PLAY_TRACKS', payload: { tracks: [{ path: '/music/other.flac' } as Track] } },
    { type: 'FORCE_PLAY_TRACK', payload: { track: { path: '/music/other.flac' } as Track } },
    { type: 'CLEAR_QUEUE', payload: {} },
  ])('drops an answer that arrives after $type', async (choice) => {
    const server = requests();
    const { store, play, ui, queue } = createTestStore();

    play(first);
    store.dispatch(choice);
    const chosen = queue();
    await server.answer(first);

    expect(queue()).toEqual(chosen);
    expect(ui().awaitedAlbum).toBeUndefined();
  });

  it('leaves the page alone when a late answer of an earlier album has failed', async () => {
    const server = requests();
    const { play, ui } = createTestStore();

    play(first);
    play(second);
    await server.fail(first);

    expect(ui().selectedAlbum).toBeNull();
    expect(ui().awaitedAlbum).toBe(second.path);
  });

  it('opens the page of an album without tracks instead of playing it', async () => {
    const server = requests();
    const { play, ui, queue } = createTestStore();

    play(first);
    await server.answer(first, []);

    expect(queue()).toEqual([]);
    expect(ui().selectedAlbum).toMatchObject({ path: first.path, tracks: [] });
    expect(ui().selectedAlbumFailed).toBeUndefined();
    expect(ui().awaitedAlbum).toBeUndefined();
  });

  it('opens the page of an album that could not be played, to say so', async () => {
    const server = requests();
    const { play, ui } = createTestStore();

    play(first);
    await server.fail(first);

    expect(ui().selectedAlbum).toMatchObject({ path: first.path, tracks: [] });
    expect(ui().selectedAlbumFailed).toBe(true);
    expect(ui().awaitedAlbum).toBeUndefined();
  });

  it.each<AppAction>([
    { type: 'SET_TAB', payload: { tab: 'equalizer' } },
    { type: 'SET_ONLINE_VIEW', payload: { view: 'archive:publicDomain' } },
    { type: 'SELECT_ALBUM', payload: { album: answerOf(second) } },
  ])('does not open the page of a failed album after $type', async (move) => {
    const server = requests();
    const { store, play, ui } = createTestStore();

    play(first);
    store.dispatch(move);
    const shown = ui().selectedAlbum;
    await server.fail(first);

    expect(ui().selectedAlbum).toBe(shown);
    expect(ui().awaitedAlbum).toBeUndefined();
  });
});
