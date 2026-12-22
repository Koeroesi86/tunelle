import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ThemeSettings } from '@shared/types/theme';
import type { UseSystemAccent } from '../../../hooks/use-system-accent-type';
import { accentPresets, defaultAccent } from '../../../theme';
import ThemeSelect from './ThemeSelect';

const noSystemAccent: UseSystemAccent = () => undefined;
const system: ThemeSettings = { mode: 'system', accent: undefined };

describe('ThemeSelect system accent', () => {
  const withAccent =
    (accent: string | undefined): UseSystemAccent =>
    (enabled) =>
      enabled ? accent : undefined;

  it('offers the accent of the system and marks it when picked', () => {
    const setAccent = vi.fn();
    const { rerender } = render(<ThemeSelect useSystemAccent={noSystemAccent} theme={system} setMode={vi.fn()} setAccent={setAccent} />);
    const button = screen.getByRole('button', { name: 'System accent' });

    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button);
    expect(setAccent).toHaveBeenCalledWith('system');

    rerender(<ThemeSelect useSystemAccent={noSystemAccent} theme={{ mode: 'system', accent: 'system' }} setMode={vi.fn()} setAccent={setAccent} />);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByRole('button', { pressed: true })).toEqual([button]);
  });

  it('says that the default accent shows when the system gives none, and not when it gives one', () => {
    const { rerender } = render(
      <ThemeSelect useSystemAccent={withAccent(undefined)} theme={{ mode: 'system', accent: 'system' }} setMode={vi.fn()} setAccent={vi.fn()} />
    );
    expect(screen.getByText('This system gives no accent colour, so the default one is shown.')).toBeTruthy();

    rerender(<ThemeSelect useSystemAccent={withAccent('#0078d4')} theme={{ mode: 'system', accent: 'system' }} setMode={vi.fn()} setAccent={vi.fn()} />);
    expect(screen.queryByText('This system gives no accent colour, so the default one is shown.')).toBeNull();
  });

  it('says nothing while the setting is another one', () => {
    render(<ThemeSelect useSystemAccent={noSystemAccent} theme={system} setMode={vi.fn()} setAccent={vi.fn()} />);

    expect(screen.queryByText('This system gives no accent colour, so the default one is shown.')).toBeNull();
  });
});

describe('ThemeSelect', () => {
  it('offers the system, light and dark modes and marks the picked one', () => {
    render(<ThemeSelect useSystemAccent={noSystemAccent} theme={{ mode: 'light', accent: undefined }} setMode={vi.fn()} setAccent={vi.fn()} />);

    expect(screen.getAllByRole('radio').map((radio) => [radio.textContent, radio.getAttribute('aria-checked')])).toEqual([
      ['System', 'false'],
      ['Light', 'true'],
      ['Dark', 'false'],
    ]);
  });

  it.each([
    ['Light', 'light'],
    ['Dark', 'dark'],
    ['System', 'system'],
  ])('picks %s', (label, mode) => {
    const setMode = vi.fn();
    render(
      <ThemeSelect
        useSystemAccent={noSystemAccent}
        theme={{ mode: mode === 'system' ? 'dark' : 'system', accent: undefined }}
        setMode={setMode}
        setAccent={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('radio', { name: label }));

    expect(setMode).toHaveBeenCalledWith(mode);
  });

  it('offers the presets, with the default accent marked until another is picked', () => {
    render(<ThemeSelect useSystemAccent={noSystemAccent} theme={system} setMode={vi.fn()} setAccent={vi.fn()} />);

    expect(screen.getAllByRole('button', { pressed: true }).map((button) => button.getAttribute('aria-label'))).toEqual([`Accent colour ${defaultAccent}`]);
    expect(screen.getAllByRole('button', { name: /^Accent colour #/ })).toHaveLength(accentPresets.length);
  });

  it('picks a preset', () => {
    const setAccent = vi.fn();
    render(<ThemeSelect useSystemAccent={noSystemAccent} theme={system} setMode={vi.fn()} setAccent={setAccent} />);

    fireEvent.click(screen.getByRole('button', { name: `Accent colour ${accentPresets[1]}` }));

    expect(setAccent).toHaveBeenCalledWith(accentPresets[1]);
  });

  it('picking the default preset goes back to the default accent', () => {
    const setAccent = vi.fn();
    render(<ThemeSelect useSystemAccent={noSystemAccent} theme={{ mode: 'system', accent: accentPresets[1] }} setMode={vi.fn()} setAccent={setAccent} />);

    fireEvent.click(screen.getByRole('button', { name: `Accent colour ${defaultAccent}` }));

    expect(setAccent).toHaveBeenCalledWith(undefined);
  });

  it('picks a custom colour, and shows the one that is set', () => {
    const setAccent = vi.fn();
    render(<ThemeSelect useSystemAccent={noSystemAccent} theme={{ mode: 'system', accent: '#123456' }} setMode={vi.fn()} setAccent={setAccent} />);
    const input = screen.getByLabelText<HTMLInputElement>('Custom accent colour');

    expect(input.value).toBe('#123456');

    fireEvent.change(input, { target: { value: '#654321' } });

    expect(setAccent).toHaveBeenCalledWith('#654321');
  });

  it('resets the accent, which is only possible once one is picked', () => {
    const setAccent = vi.fn();
    const { rerender } = render(<ThemeSelect useSystemAccent={noSystemAccent} theme={system} setMode={vi.fn()} setAccent={setAccent} />);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Reset' }).disabled).toBe(true);

    rerender(<ThemeSelect useSystemAccent={noSystemAccent} theme={{ mode: 'system', accent: '#123456' }} setMode={vi.fn()} setAccent={setAccent} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));

    expect(setAccent).toHaveBeenCalledWith(undefined);
  });

  it('offers the colour of the album art, marked while it is set and with no preset marked', () => {
    const setAccent = vi.fn();
    const { rerender } = render(<ThemeSelect useSystemAccent={noSystemAccent} theme={system} setMode={vi.fn()} setAccent={setAccent} />);
    const auto = screen.getByRole('button', { name: 'Automatic (from album art)' });
    expect(auto.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(auto);
    expect(setAccent).toHaveBeenCalledWith('auto');

    rerender(<ThemeSelect useSystemAccent={noSystemAccent} theme={{ mode: 'system', accent: 'auto' }} setMode={vi.fn()} setAccent={setAccent} />);
    expect(auto.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByRole('button', { pressed: true })).toEqual([auto]);
  });
});
