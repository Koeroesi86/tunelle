import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setBackend } from '../backend/backend';
import { useFfmpegStatus } from './ffmpeg-status';

const status = { usable: true, added: ['aac'], records: [], fromEnvironment: false, store: false };

describe('useFfmpegStatus', () => {
  const send = vi.fn();
  const heard: ((payload: unknown) => void)[] = [];

  beforeEach(() => {
    send.mockReset();
    setBackend({
      send,
      on: (_channel, listener) => void heard.push(listener as (payload: unknown) => void),
      resolveUrl: (route) => route,
      pathForFile: () => '',
      capabilities: { blur: false, opaque: false, mpris: false, engineControls: false, engineMissing: false, flatpak: false },
    });
  });

  it('asks for the status and holds the one that the main process sends', () => {
    const { result } = renderHook(() => useFfmpegStatus());
    act(() => heard[0]?.(status));

    expect(send).toHaveBeenCalledWith('FFMPEG_GET_STATUS');
    expect(result.current.status).toEqual(status);
  });

  it('ignores a message that is not a status', () => {
    const { result } = renderHook(() => useFfmpegStatus());
    act(() => heard[0]?.({ usable: 'yes' }));

    expect(heard).toHaveLength(2);
    expect(result.current.status).toBeUndefined();
  });

  it('asks for a search, holds what is found and chooses by number', () => {
    const detected = [{ path: '/usr/bin/ffmpeg', usable: true, added: [] }];
    const { result } = renderHook(() => useFfmpegStatus());
    act(() => heard[1]?.({ detected, hostCommand: 'flatpak override x' }));
    act(() => heard[1]?.({ detected: 'no' }));
    result.current.detect();
    result.current.chooseDetected(0);

    expect(result.current.detected).toEqual(detected);
    expect(result.current.hostCommand).toBe('flatpak override x');
    expect(send.mock.calls.slice(1)).toEqual([['FFMPEG_DETECT'], ['FFMPEG_CHOOSE_DETECTED', 0]]);
  });

  it('sends the actions without a path', () => {
    const { result } = renderHook(() => useFfmpegStatus());
    result.current.choose();
    result.current.reset();
    result.current.clearRecords();
    result.current.setRuntime(false);

    expect(send.mock.calls.slice(1)).toEqual([['FFMPEG_CHOOSE'], ['FFMPEG_RESET'], ['FFMPEG_CLEAR_RECORDS'], ['FFMPEG_SET_RUNTIME', false]]);
  });
});
