import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Track } from '@shared/types/library';
import NowPlaying from './NowPlaying';

const renderFavourite = () => null;
const renderLoudness = ({ path, duration, sampleRate }: { path?: string; duration?: number; sampleRate?: number }) => (
  <div data-testid="loudness" data-duration={duration} data-rate={sampleRate}>
    {path}
  </div>
);

const flac: Track = {
  path: '/music/1.flac',
  artist: 'Artist',
  album: 'Album',
  title: 'One',
  year: 2020,
  track: 1,
  disk: 1,
  genre: '',
  picture: null,
  duration: 60,
  codec: 'FLAC',
  lossless: 1,
  bitDepth: 16,
  sampleRate: 44100,
};
const mp3: Track = {
  ...flac,
  path: '/music/2.mp3',
  title: 'Two',
  track: 2,
  duration: 125,
  codec: 'MP3',
  lossless: 0,
  bitrate: 320000,
  bitDepth: null,
  sampleRate: null,
};

const renderPage = (props: Partial<Parameters<typeof NowPlaying>[0]> = {}) =>
  render(
    <NowPlaying
      renderFavourite={renderFavourite}
      renderLoudness={renderLoudness}
      nowPlaying={[flac, mp3]}
      currentSong={flac}
      streamTitle={null}
      streamArt={null}
      streamSampleRate={null}
      isPlaying
      goneItems={[]}
      playTrack={vi.fn()}
      moveTrack={vi.fn()}
      removeTrack={vi.fn()}
      clearQueue={vi.fn()}
      openLibrary={vi.fn()}
      {...props}
    />
  );

describe('NowPlaying', () => {
  it('shows the format of the current song and of each track of the list', () => {
    renderPage();

    expect(screen.getAllByText('FLAC 16/44.1')).toHaveLength(2);
    expect(screen.getByText('MP3 320')).toBeTruthy();
  });

  it.each([
    ['a track of the library', flac.path, true],
    ['a radio station', 'radio:96062a07-0f4b-4a7b-9f0b-2a6f4a2c1e11', true],
    ['a track of a Subsonic server', 'subsonic:5f6a1c1e-7d1c-4c3e-9d3b-2f7a7f0a1b11:42', true],
    ['a track of a Jellyfin server', 'jellyfin:5f6a1c1e-7d1c-4c3e-9d3b-2f7a7f0a1b11:42', true],
    ['a track of a Plex server', 'plex:5f6a1c1e-7d1c-4c3e-9d3b-2f7a7f0a1b11:42', true],
    ['a track of a host that is followed', 'remote://One', false],
  ])('offers the like button for what can be asked for again: %s', (_name, path, offered) => {
    const current = { ...flac, path };
    renderPage({ currentSong: current, nowPlaying: [current], renderFavourite: () => <button type="button">Like</button> });

    expect(screen.queryByRole('button', { name: 'Like' }) !== null).toBe(offered);
  });

  it('plays a track from the button that replaces its number', () => {
    const playTrack = vi.fn();
    renderPage({ playTrack });

    fireEvent.click(screen.getByRole('button', { name: 'Play Two' }));

    expect(playTrack).toHaveBeenCalledWith(mp3);
  });

  it('still plays a track on a double click of its row', () => {
    const playTrack = vi.fn();
    renderPage({ playTrack });

    fireEvent.doubleClick(screen.getByTitle('#2 Two'));

    expect(playTrack).toHaveBeenCalledWith(mp3);
  });

  it('shows the number of the other tracks and a meter instead of the number of the current one', () => {
    renderPage();
    const [first, second] = screen.getAllByRole('button', { name: /^Play / }).map((button) => button.previousElementSibling);

    expect(first?.querySelector('i')).not.toBeNull();
    expect(first?.textContent).toBe('');
    expect(second?.textContent).toBe('2');
  });

  it('numbers the rows by their place in the queue, not by the number of the track on its album', () => {
    renderPage({
      nowPlaying: [
        { ...mp3, track: 9 },
        { ...flac, track: 5 },
      ],
      currentSong: null,
    });
    const numbers = screen.getAllByRole('button', { name: /^Play / }).map((button) => button.previousElementSibling?.textContent);

    expect(numbers).toEqual(['1', '2']);
    expect(screen.getByTitle('#2 One')).toBeTruthy();
  });

  it('stops the meter while paused', () => {
    const { container, rerender } = renderPage({ isPlaying: false });

    expect(container.querySelector('[class*="paused"]')).not.toBeNull();

    rerender(
      <NowPlaying
        renderFavourite={renderFavourite}
        renderLoudness={renderLoudness}
        nowPlaying={[flac, mp3]}
        currentSong={flac}
        streamTitle={null}
        streamArt={null}
        streamSampleRate={null}
        isPlaying
        goneItems={[]}
        playTrack={vi.fn()}
        moveTrack={vi.fn()}
        removeTrack={vi.fn()}
        clearQueue={vi.fn()}
        openLibrary={vi.fn()}
      />
    );

    expect(container.querySelector('[class*="paused"]')).toBeNull();
  });

  it('counts the tracks and adds up their length', () => {
    renderPage();

    expect(screen.getByText('Up next · 2 tracks')).toBeTruthy();
    expect(screen.getByText('00:03:05')).toBeTruthy();
  });

  it('shows the length of each track', () => {
    renderPage();

    expect(screen.getByText('00:01:00')).toBeTruthy();
    expect(screen.getByText('00:02:05')).toBeTruthy();
  });

  it('puts the current track in the middle of the list when it opens', () => {
    const heights = { offsetTop: 300, clientHeight: 100, offsetHeight: 40 } as const;
    const originals = Object.entries(heights).map(([name]) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)] as const);
    Object.entries(heights).forEach(([name, value]) => Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value }));

    try {
      const { container } = renderPage({ currentSong: mp3 });

      expect(container.querySelector('[class*="tracks"]')?.scrollTop).toBe(270);
    } finally {
      originals.forEach(([name, descriptor]) => descriptor && Object.defineProperty(HTMLElement.prototype, name, descriptor));
    }
  });

  it('removes the track of a row from the queue', () => {
    const removeTrack = vi.fn();
    renderPage({ removeTrack });

    fireEvent.click(screen.getByRole('button', { name: 'Remove Two from the queue' }));

    expect(removeTrack).toHaveBeenCalledWith(1);
  });

  it('keeps the song that plays in the queue', () => {
    renderPage();

    expect((screen.getByRole('button', { name: 'Remove One from the queue' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Remove Two from the queue' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('moves a track to the place of the row it is dropped on', () => {
    const moveTrack = vi.fn();
    renderPage({ moveTrack });
    const [first, second] = [screen.getByTitle('#1 One'), screen.getByTitle('#2 Two')];

    fireEvent.dragStart(first, { dataTransfer: { setData: vi.fn(), effectAllowed: '' } });
    fireEvent.dragOver(second);
    fireEvent.drop(second);

    expect(moveTrack).toHaveBeenCalledWith(0, 1);
  });

  it.each([
    ['ArrowDown', 0, 1],
    ['ArrowUp', 1, 0],
  ])('moves the row that has the focus with Alt and %s', (key, from, to) => {
    const moveTrack = vi.fn();
    renderPage({ moveTrack });

    fireEvent.keyDown(screen.getByTitle(`#${from + 1} ${from ? 'Two' : 'One'}`), { key, altKey: true });

    expect(moveTrack).toHaveBeenCalledWith(from, to);
  });

  it('gives the focus back to the row once it has moved', () => {
    const moveTrack = vi.fn();
    const { rerender } = renderPage({ moveTrack });

    fireEvent.keyDown(screen.getByTitle('#1 One'), { key: 'ArrowDown', altKey: true });
    rerender(
      <NowPlaying
        renderFavourite={renderFavourite}
        renderLoudness={renderLoudness}
        nowPlaying={[mp3, flac]}
        currentSong={flac}
        streamTitle={null}
        streamArt={null}
        streamSampleRate={null}
        isPlaying
        goneItems={[]}
        playTrack={vi.fn()}
        moveTrack={moveTrack}
        removeTrack={vi.fn()}
        clearQueue={vi.fn()}
        openLibrary={vi.fn()}
      />
    );

    expect(document.activeElement).toBe(screen.getByTitle('#2 One'));
  });

  it('does not move the first row up or the last row down, nor take the focus later', () => {
    const moveTrack = vi.fn();
    const { rerender } = renderPage({ moveTrack });

    fireEvent.keyDown(screen.getByTitle('#1 One'), { key: 'ArrowUp', altKey: true });
    fireEvent.keyDown(screen.getByTitle('#2 Two'), { key: 'ArrowDown', altKey: true });
    rerender(
      <NowPlaying
        renderFavourite={renderFavourite}
        renderLoudness={renderLoudness}
        nowPlaying={[flac, mp3, { ...mp3, path: '/music/3.mp3', title: 'Three' }]}
        currentSong={flac}
        streamTitle={null}
        streamArt={null}
        streamSampleRate={null}
        isPlaying
        goneItems={[]}
        playTrack={vi.fn()}
        moveTrack={moveTrack}
        removeTrack={vi.fn()}
        clearQueue={vi.fn()}
        openLibrary={vi.fn()}
      />
    );

    expect(moveTrack).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
  });

  it('does not move a row for the arrow keys alone, or from a button inside it', () => {
    const moveTrack = vi.fn();
    renderPage({ moveTrack });

    fireEvent.keyDown(screen.getByTitle('#1 One'), { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Remove Two from the queue' }), { key: 'ArrowUp', altKey: true });

    expect(moveTrack).not.toHaveBeenCalled();
  });

  it('clears the queue on the second click, and asks first', () => {
    const clearQueue = vi.fn();
    renderPage({ clearQueue });

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(clearQueue).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Clear the queue?' }));
    expect(clearQueue).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Clear' })).toBeTruthy();
  });

  it('forgets the question when the button loses the focus', () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    fireEvent.blur(screen.getByRole('button', { name: 'Clear the queue?' }));

    expect(screen.getByRole('button', { name: 'Clear' })).toBeTruthy();
  });

  it('can clear a queue of the song that plays alone, as that stops it', () => {
    renderPage({ nowPlaying: [flac] });

    expect((screen.getByRole('button', { name: 'Clear' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('shows a message and a way into the library when nothing is loaded', () => {
    const openLibrary = vi.fn();
    renderPage({ nowPlaying: [], currentSong: null, openLibrary });

    expect(screen.getByText('Nothing is playing')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Open library' }));

    expect(openLibrary).toHaveBeenCalledTimes(1);
  });

  describe('the loudness of the song', () => {
    it('is shown for the track that plays', () => {
      renderPage();

      expect(screen.getByTestId('loudness').textContent).toBe('/music/1.flac');
    });

    it('is given the length of the track, for the moment that plays', () => {
      renderPage();

      expect(screen.getByTestId('loudness').getAttribute('data-duration')).toBe('60');
    });

    it('is given no length for a track the library has none of', () => {
      renderPage({ currentSong: { ...flac, duration: null } });

      expect(screen.getByTestId('loudness').hasAttribute('data-duration')).toBe(false);
    });

    it('is given the rate of the file', () => {
      renderPage();

      expect(screen.getByTestId('loudness').getAttribute('data-rate')).toBe('44100');
    });

    it('is given the rate found in the stream, and no file, for a radio station', () => {
      renderPage({ currentSong: { ...flac, path: 'radio:abc' }, streamSampleRate: 48000 });

      const panel = screen.getByTestId('loudness');
      expect(panel.getAttribute('data-rate')).toBe('48000');
      expect(panel.textContent).toBe('');
    });

    it('is given no rate for a station until the stream tells it', () => {
      renderPage({ currentSong: { ...flac, path: 'radio:abc' } });

      expect(screen.getByTestId('loudness').hasAttribute('data-rate')).toBe(false);
    });

    it('is given no file for a track of a server of the user', () => {
      renderPage({ currentSong: { ...flac, path: 'subsonic:5f6a1c1e-7d1c-4c3e-9d3b-2f7a7f0a1b11:s1' } });

      expect(screen.getByTestId('loudness').textContent).toBe('');
    });
  });
});

describe('the queue with a track of an item that is gone', () => {
  const gone: Track = { ...flac, path: 'archive:gone:1.flac', title: 'Lost' };

  it('says that it is not available and does not play it', () => {
    const playTrack = vi.fn();
    renderPage({ nowPlaying: [flac, gone], goneItems: ['gone'], playTrack });

    expect(screen.getByText('Not available')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Play Lost' })).toHaveProperty('disabled', true);
    fireEvent.doubleClick(screen.getByTitle('#2 Lost'));
    expect(playTrack).not.toHaveBeenCalled();
  });

  it('can be taken out of the queue', () => {
    const removeTrack = vi.fn();
    renderPage({ nowPlaying: [flac, gone], goneItems: ['gone'], removeTrack });

    fireEvent.click(screen.getByRole('button', { name: 'Remove Lost from the queue' }));
    expect(removeTrack).toHaveBeenCalledWith(1);
  });
});
