import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ArchiveCredit from './ArchiveCredit';

const band = { collection: { identifier: 'SineWaves', name: 'The Sine Waves', notice: '<p>No commercial gain.</p>' } };

const show = (path = 'archive:show', loadCredit = vi.fn().mockResolvedValue({}), openPage = vi.fn()) =>
  render(<ArchiveCredit path={path} loadCredit={loadCredit} openPage={openPage} />);

describe('ArchiveCredit', () => {
  it('credits the Archive and opens the page of the item', async () => {
    const openPage = vi.fn();
    const loadCredit = vi.fn().mockResolvedValue({});
    show('archive:show', loadCredit, openPage);

    expect(screen.getByText('From the Internet Archive')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open this item on archive.org' }));

    expect(openPage).toHaveBeenCalledWith('show');
    expect(loadCredit).toHaveBeenCalledWith('archive:show');
    await Promise.resolve();
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('shows the rights notice of the band as plain text, and opens its collection', async () => {
    const openPage = vi.fn();
    show('archive:show', vi.fn().mockResolvedValue(band), openPage);

    expect(await screen.findByRole('heading', { name: 'Rights notice of The Sine Waves' })).toBeTruthy();
    expect(screen.getByText('No commercial gain.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open the collection of The Sine Waves on archive.org' }));

    expect(openPage).toHaveBeenCalledWith('SineWaves');
  });

  it('links a collection that has no notice, with no heading for one', async () => {
    show('archive:show', vi.fn().mockResolvedValue({ collection: { identifier: 'SineWaves', name: 'The Sine Waves' } }));

    expect(await screen.findByRole('button', { name: 'Open the collection of The Sine Waves on archive.org' })).toBeTruthy();
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('says that the notice could not be loaded, and keeps the link to the item', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    show('archive:show', vi.fn().mockRejectedValue(new Error('offline')));

    expect((await screen.findByRole('alert')).textContent).toBe('The rights notice of this item could not be loaded.');
    expect(screen.getByRole('button', { name: 'Open this item on archive.org' })).toBeTruthy();
    error.mockRestore();
  });

  it('does not show the notice of the item before on another one', async () => {
    const loadCredit = vi
      .fn()
      .mockResolvedValueOnce(band)
      .mockReturnValue(new Promise(() => undefined));
    const { rerender } = show('archive:show', loadCredit);
    await screen.findByRole('heading');

    rerender(<ArchiveCredit path="archive:other" loadCredit={loadCredit} openPage={vi.fn()} />);

    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('is nothing for a path of no item', () => {
    const { container } = show('/music/Bach');

    expect(container.textContent).toBe('');
  });
});
