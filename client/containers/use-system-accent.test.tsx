import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setBackend } from '../backend/backend';
import { useSystemAccent } from './use-system-accent';

describe('useSystemAccent', () => {
  const send = vi.fn();
  const heard: Array<(payload: unknown) => void> = [];
  const tell = (payload: unknown) => act(() => heard.forEach((listener) => listener(payload)));

  beforeEach(() => {
    send.mockReset();
    heard.length = 0;
    setBackend({
      send,
      on: (_channel, listener) => void heard.push(listener as (payload: unknown) => void),
      resolveUrl: (route) => route,
      pathForFile: () => '',
      capabilities: { blur: false, opaque: false, mpris: false, engineControls: false, engineMissing: false, flatpak: false },
    });
  });

  it('asks for nothing while it is off', () => {
    const { result } = renderHook(() => useSystemAccent(false));

    expect(send).not.toHaveBeenCalled();
    expect(result.current).toBeUndefined();
  });

  it('asks for the accent, shows it and follows a change', () => {
    const { result } = renderHook(() => useSystemAccent(true));

    expect(send).toHaveBeenCalledWith('SYSTEM_ACCENT_GET');
    tell('#0078d4');
    expect(result.current).toBe('#0078d4');
    tell('#e81123');
    expect(result.current).toBe('#e81123');
  });

  it.each([undefined, 'blue', '#fff', 5])('has no accent for %j', (payload) => {
    const { result } = renderHook(() => useSystemAccent(true));

    tell('#0078d4');
    tell(payload);
    expect(result.current).toBeUndefined();
  });

  it('ignores what it hears after it is turned off', () => {
    const { result, rerender } = renderHook(({ on }) => useSystemAccent(on), { initialProps: { on: true } });

    rerender({ on: false });
    tell('#0078d4');
    expect(result.current).toBeUndefined();
  });
});
