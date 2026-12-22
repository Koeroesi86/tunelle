import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { useEffect, useState } from 'react';
import type { UseSystemAccent } from '../../../hooks/use-system-accent-type';
import { accentSurfaces, accentTokens, contrastRatio, defaultAccent, panelSurfaces } from '../../../theme';
import ThemeProvider from './ThemeProvider';

const coverAccent = vi.hoisted(() => vi.fn());

type Listener = () => void;

const system = { dark: false, listeners: new Set<Listener>() };

const stubMatchMedia = () =>
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return system.dark;
    },
    addEventListener: (_: string, listener: Listener) => system.listeners.add(listener),
    removeEventListener: (_: string, listener: Listener) => system.listeners.delete(listener),
  }));

const changeSystem = (dark: boolean) =>
  act(() => {
    system.dark = dark;
    system.listeners.forEach((listener) => listener());
  });

const root = document.documentElement;

const reported = { value: undefined as string | undefined, listeners: new Set<() => void>() };

/** The hook of the container, which reads what the host reports: here what `tell` says, and only while enabled */
const fakeSystemAccent: UseSystemAccent = (enabled) => {
  const [value, setValue] = useState(reported.value);

  useEffect(() => {
    const update = () => setValue(reported.value);

    reported.listeners.add(update);
    return () => void reported.listeners.delete(update);
  }, []);

  return enabled ? value : undefined;
};

const tell = (accent: string | undefined) =>
  act(() => {
    reported.value = accent;
    reported.listeners.forEach((listener) => listener());
  });

describe('ThemeProvider', () => {
  beforeEach(() => {
    system.dark = false;
    reported.value = undefined;
    system.listeners.clear();
    stubMatchMedia();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    root.removeAttribute('data-theme');
    root.removeAttribute('style');
  });

  it('shows its children', () => {
    render(
      <ThemeProvider useSystemAccent={fakeSystemAccent} readAccent={coverAccent} reduceMotion={false} theme={{ mode: 'system', accent: undefined }}>
        content
      </ThemeProvider>
    );

    expect(screen.getByText('content')).toBeTruthy();
  });

  describe('with the accent of the system', () => {
    const shown = () => root.style.getPropertyValue('--accent');
    const renderWith = (mode: 'light' | 'dark') =>
      render(
        <ThemeProvider useSystemAccent={fakeSystemAccent} readAccent={coverAccent} reduceMotion={false} theme={{ mode, accent: 'system' }}>
          content
        </ThemeProvider>
      );

    it('sets the accent properties from it and follows a change', () => {
      renderWith('dark');
      expect(shown()).toBe(accentTokens(undefined, 'dark')['--accent']);

      tell('#0078d4');
      expect(shown()).toBe(accentTokens('#0078d4', 'dark')['--accent']);

      tell('#e81123');
      expect(shown()).toBe(accentTokens('#e81123', 'dark')['--accent']);
    });

    it('falls back to the default accent where the system has none', () => {
      renderWith('dark');
      tell('#0078d4');
      tell(undefined);

      expect(shown()).toBe(accentTokens(defaultAccent, 'dark')['--accent']);
    });

    it.each(['light', 'dark'] as const)('keeps the accent of the system readable as text on the %s theme', (mode) => {
      renderWith(mode);
      tell('#ffff00');

      expect(shown()).toBe(accentTokens('#ffff00', mode)['--accent']);
      expect(contrastRatio(shown(), accentSurfaces[mode])).toBeGreaterThanOrEqual(4.5);
    });

    it('ignores the accent of the system while another accent is picked', () => {
      render(
        <ThemeProvider useSystemAccent={fakeSystemAccent} readAccent={coverAccent} reduceMotion={false} theme={{ mode: 'dark', accent: '#4cc38a' }}>
          content
        </ThemeProvider>
      );
      tell('#0078d4');

      expect(shown()).toBe(accentTokens('#4cc38a', 'dark')['--accent']);
    });
  });

  it('follows the system in the system mode, live', () => {
    system.dark = true;
    render(
      <ThemeProvider useSystemAccent={fakeSystemAccent} readAccent={coverAccent} reduceMotion={false} theme={{ mode: 'system', accent: undefined }}>
        content
      </ThemeProvider>
    );
    expect(root.dataset.theme).toBe('dark');

    changeSystem(false);
    expect(root.dataset.theme).toBe('light');

    changeSystem(true);
    expect(root.dataset.theme).toBe('dark');
  });

  it.each([
    ['light', true],
    ['light', false],
    ['dark', true],
    ['dark', false],
  ] as const)('shows %s whatever the system is (dark %s)', (mode, systemDark) => {
    system.dark = systemDark;
    render(
      <ThemeProvider useSystemAccent={fakeSystemAccent} readAccent={coverAccent} reduceMotion={false} theme={{ mode, accent: undefined }}>
        content
      </ThemeProvider>
    );
    changeSystem(!systemDark);

    expect(root.dataset.theme).toBe(mode);
  });

  it('switches when the picked mode changes, and follows the system again with system', () => {
    system.dark = true;
    const { rerender } = render(
      <ThemeProvider useSystemAccent={fakeSystemAccent} readAccent={coverAccent} reduceMotion={false} theme={{ mode: 'light', accent: undefined }}>
        content
      </ThemeProvider>
    );
    expect(root.dataset.theme).toBe('light');

    rerender(
      <ThemeProvider useSystemAccent={fakeSystemAccent} readAccent={coverAccent} reduceMotion={false} theme={{ mode: 'system', accent: undefined }}>
        content
      </ThemeProvider>
    );
    expect(root.dataset.theme).toBe('dark');
  });

  it('puts the accent on the root, readable on the theme, and back to the default with undefined', () => {
    const { rerender } = render(
      <ThemeProvider useSystemAccent={fakeSystemAccent} readAccent={coverAccent} reduceMotion={false} theme={{ mode: 'dark', accent: '#0000ff' }}>
        content
      </ThemeProvider>
    );
    const blue = accentTokens('#0000ff', 'dark');
    expect(root.style.getPropertyValue('--accent')).toBe(blue['--accent']);
    expect(root.style.getPropertyValue('--accent-contrast')).toBe(blue['--accent-contrast']);

    rerender(
      <ThemeProvider useSystemAccent={fakeSystemAccent} readAccent={coverAccent} reduceMotion={false} theme={{ mode: 'light', accent: '#0000ff' }}>
        content
      </ThemeProvider>
    );
    expect(root.style.getPropertyValue('--accent')).toBe(accentTokens('#0000ff', 'light')['--accent']);

    rerender(
      <ThemeProvider useSystemAccent={fakeSystemAccent} readAccent={coverAccent} reduceMotion={false} theme={{ mode: 'dark', accent: undefined }}>
        content
      </ThemeProvider>
    );
    expect(root.style.getPropertyValue('--accent')).toBe(defaultAccent);
  });

  it('takes the accent from the cover in the automatic setting, and the default without one', async () => {
    coverAccent.mockResolvedValue('#0000ff');
    const { rerender } = render(
      <ThemeProvider
        useSystemAccent={fakeSystemAccent}
        readAccent={coverAccent}
        reduceMotion={false}
        theme={{ mode: 'dark', accent: 'auto' }}
        cover="tunelle://app/albumart/a-optimized.png"
      >
        content
      </ThemeProvider>
    );
    await waitFor(() => expect(root.style.getPropertyValue('--accent')).toBe(accentTokens('#0000ff', 'dark')['--accent']));
    expect(coverAccent).toHaveBeenCalledWith('tunelle://app/albumart/a-optimized.png');

    rerender(
      <ThemeProvider useSystemAccent={fakeSystemAccent} readAccent={coverAccent} reduceMotion={false} theme={{ mode: 'dark', accent: 'auto' }}>
        content
      </ThemeProvider>
    );
    await waitFor(() => expect(root.style.getPropertyValue('--accent')).toBe(defaultAccent));
  });

  it('does not read the cover with a picked accent', () => {
    coverAccent.mockClear();
    render(
      <ThemeProvider
        useSystemAccent={fakeSystemAccent}
        readAccent={coverAccent}
        reduceMotion={false}
        theme={{ mode: 'dark', accent: '#0000ff' }}
        cover="tunelle://app/albumart/a-optimized.png"
      >
        content
      </ThemeProvider>
    );

    expect(coverAccent).not.toHaveBeenCalled();
  });

  it('stops listening to the system once it is gone', () => {
    const { unmount } = render(
      <ThemeProvider useSystemAccent={fakeSystemAccent} readAccent={coverAccent} reduceMotion={false} theme={{ mode: 'system', accent: undefined }}>
        content
      </ThemeProvider>
    );
    unmount();

    expect(system.listeners.size).toBe(0);
  });

  it('puts the setting for reduced motion on the root element', () => {
    const { rerender } = render(
      <ThemeProvider useSystemAccent={fakeSystemAccent} readAccent={coverAccent} reduceMotion theme={{ mode: 'dark', accent: undefined }}>
        content
      </ThemeProvider>
    );
    expect(root.hasAttribute('data-reduce-motion')).toBe(true);

    rerender(
      <ThemeProvider useSystemAccent={fakeSystemAccent} readAccent={coverAccent} reduceMotion={false} theme={{ mode: 'dark', accent: undefined }}>
        content
      </ThemeProvider>
    );
    expect(root.hasAttribute('data-reduce-motion')).toBe(false);
  });
});

describe('the stylesheet of the theme', () => {
  const stylesheet = readFileSync(resolve(__dirname, 'ThemeProvider.scss'), 'utf8');

  it.each(['dark', 'light'] as const)('shows the %s default accent and panel until the provider runs', (theme) => {
    const set = stylesheet.split(new RegExp(`@mixin ${theme} \\{`))[1].split('\n}\n')[0];
    const { '--accent': accent, '--accent-contrast': contrast } = accentTokens(undefined, theme);

    expect(set).toContain(`--accent: ${accent};`);
    expect(set).toContain(`--accent-contrast: ${contrast};`);
    expect(set).toContain(`--panel-solid: ${panelSurfaces[theme]};`);
  });
});
