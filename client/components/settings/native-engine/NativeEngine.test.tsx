import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import NativeEngine from './NativeEngine';

describe('NativeEngine', () => {
  it('asks to play with the engine, and shows that it does', () => {
    const toggle = vi.fn();
    render(<NativeEngine enabled toggle={toggle} />);
    const control = screen.getByRole('switch', { name: 'Native audio engine (experimental)' });

    fireEvent.click(control);

    expect(control.getAttribute('aria-checked')).toBe('true');
    expect(toggle).toHaveBeenCalledOnce();
  });
});
