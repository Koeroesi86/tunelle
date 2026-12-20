import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import NativeEngine from './NativeEngine';

describe('NativeEngine', () => {
  it('asks to play with the engine, and shows that it does', () => {
    const toggle = vi.fn();
    render(<NativeEngine enabled missing={false} toggle={toggle} bitPerfect={false} toggleBitPerfect={vi.fn()} />);
    const control = screen.getByRole('switch', { name: 'Native audio engine (experimental)' });

    fireEvent.click(control);

    expect(control.getAttribute('aria-checked')).toBe('true');
    expect(toggle).toHaveBeenCalledOnce();
  });

  it('offers bit-perfect output only with the engine on', () => {
    const toggleBitPerfect = vi.fn();
    const props = { missing: false, toggle: vi.fn(), bitPerfect: false, toggleBitPerfect };
    const { rerender } = render(<NativeEngine enabled={false} {...props} />);
    expect(screen.queryByRole('switch', { name: 'Bit-perfect output' })).toBeNull();

    rerender(<NativeEngine enabled {...props} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Bit-perfect output' }));

    expect(toggleBitPerfect).toHaveBeenCalledOnce();
  });

  it('says in a Flatpak that the output is shared, and only with the engine on', () => {
    const props = { missing: false, flatpak: true, toggle: vi.fn(), bitPerfect: false, toggleBitPerfect: vi.fn() };
    const { rerender } = render(<NativeEngine enabled={false} {...props} />);
    expect(screen.queryByText(/In the Flatpak the sound goes/)).toBeNull();

    rerender(<NativeEngine enabled {...props} />);
    expect(screen.queryByText(/In the Flatpak the sound goes/)).not.toBeNull();

    rerender(<NativeEngine enabled {...props} flatpak={false} />);
    expect(screen.queryByText(/In the Flatpak the sound goes/)).toBeNull();
  });

  it('is disabled and says why when there is no engine to start', () => {
    render(<NativeEngine enabled={false} missing toggle={vi.fn()} bitPerfect={false} toggleBitPerfect={vi.fn()} />);

    expect(screen.getByRole('switch', { name: 'Native audio engine (experimental)' })).toHaveProperty('disabled', true);
    expect(screen.queryByText('Not available: there is no audio engine program here.')).not.toBeNull();
  });
});
