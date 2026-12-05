import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setBackend } from '../backend/backend';
import { useFfmpegStatus } from './ffmpeg-status';

const status = { usable: true, added: ['aac'], records: [], fromEnvironment: false };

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
      capabilities: { blur: false, opaque: false, mpris: false },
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

    expect(heard).toHaveLength(1);
    expect(result.current.status).toBeUndefined();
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
