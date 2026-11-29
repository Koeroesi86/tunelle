import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ArchiveCollection } from '@shared/schemas/sources';
import ArchiveLibrary from '../archive-library/ArchiveLibrary';
import OnlineSources from './OnlineSources';

const props = (view: Parameters<typeof OnlineSources>[0]['view'], setView = vi.fn()) => ({
  view,
  setView,
  radio: <div>radio-slot</div>,
  renderArchive: (collection: string) => <div>{`archive-${collection}`}</div>,
  nearby: <div>nearby-slot</div>,
  renderServers: (kind: string, openSection: (section: 'albums') => void) => (
    <button type="button" onClick={() => openSection('albums')}>{`servers-${kind}`}</button>
  ),
  renderLibrary: (kind: string, section: string) => <div>{`library-${kind}-${section}`}</div>,
});

describe('OnlineSources', () => {
  it('shows the radio slot', () => {
    render(<OnlineSources {...props('radio')} />);

    expect(screen.getByText('radio-slot')).toBeTruthy();
  });

  it('searches a collection of the Internet Archive only while its page is shown', () => {
    const { rerender } = render(<OnlineSources {...props('radio')} />);
    expect(screen.queryByText(/^archive-/)).toBeNull();

    rerender(<OnlineSources {...props('archive:live')} />);
    expect(screen.getAllByText(/^archive-/).map(({ textContent }) => textContent)).toEqual(['archive-live']);
    rerender(<OnlineSources {...props('archive:publicDomain')} />);

    expect(screen.getAllByText(/^archive-/).map(({ textContent }) => textContent)).toEqual(['archive-publicDomain']);
  });

  it('starts a collection of the Internet Archive without what was chosen on the other one', () => {
    const renderArchive = (collection: ArchiveCollection) => <ArchiveLibrary collection={collection} browsed={{}} renderAlbums={() => null} />;
    const { rerender } = render(<OnlineSources {...props('archive:live')} renderArchive={renderArchive} />);
    fireEvent.click(screen.getByRole('button', { name: 'Lossless only' }));

    rerender(<OnlineSources {...props('archive:publicDomain')} renderArchive={renderArchive} />);

    expect(screen.getByRole('button', { name: 'Lossless only' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('opens a section of the library from the servers of a kind', () => {
    const setView = vi.fn();
    render(<OnlineSources {...props('plex', setView)} />);
    fireEvent.click(screen.getByText('servers-plex'));

    expect(setView).toHaveBeenCalledWith('plex:albums');
  });

  it('fills the nearby slot and the library only while they are shown', () => {
    const { rerender } = render(<OnlineSources {...props('radio')} />);
    expect(screen.queryByText('nearby-slot')).toBeNull();
    expect(screen.queryByText('library-jellyfin-tracks')).toBeNull();

    rerender(<OnlineSources {...props('nearby')} />);
    expect(screen.getByText('nearby-slot')).toBeTruthy();
    rerender(<OnlineSources {...props('jellyfin:tracks')} />);
    expect(screen.getByText('library-jellyfin-tracks')).toBeTruthy();
  });
});
