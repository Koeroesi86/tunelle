import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import MissingDecodersNotice from './MissingDecodersNotice';

describe('MissingDecodersNotice', () => {
  it('shows nothing when every codec of the library plays', () => {
    const { container } = render(<MissingDecodersNotice codecs={[]} openSettings={vi.fn()} />);

    expect(container.textContent).toBe('');
  });

  it('names the codecs that cannot be played and goes to the settings', () => {
    const openSettings = vi.fn();
    render(<MissingDecodersNotice codecs={['AAC', 'WMA']} openSettings={openSettings} />);

    expect(screen.getByText(/AAC, WMA needs an ffmpeg that can decode it/)).toBeTruthy();
    fireEvent.click(screen.getByText('Set up ffmpeg'));
    expect(openSettings).toHaveBeenCalled();
  });

  it('goes away with Not now', () => {
    render(<MissingDecodersNotice codecs={['AAC']} openSettings={vi.fn()} />);

    fireEvent.click(screen.getByText('Not now'));

    expect(screen.queryByText('Set up ffmpeg')).toBeNull();
  });
});
