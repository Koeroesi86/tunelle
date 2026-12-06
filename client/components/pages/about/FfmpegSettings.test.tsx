import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { DetectedFfmpeg, FfmpegStatus } from '@shared/ffmpeg/schema';
import FfmpegSettings from './FfmpegSettings';

const choose = vi.fn();
const reset = vi.fn();
const clearRecords = vi.fn();
const setRuntime = vi.fn();
const detect = vi.fn();
const chooseDetected = vi.fn();

const show = (status: FfmpegStatus | undefined, detected?: DetectedFfmpeg[]) =>
  render(
    <FfmpegSettings
      status={status}
      detected={detected}
      detect={detect}
      chooseDetected={chooseDetected}
      choose={choose}
      reset={reset}
      clearRecords={clearRecords}
      setRuntime={setRuntime}
    />
  );

const base: FfmpegStatus = { usable: true, added: [], records: [], fromEnvironment: false };

describe('FfmpegSettings', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows nothing until the main process has sent the status', () => {
    show(undefined);

    expect(screen.queryByText('Custom ffmpeg')).toBeNull();
  });

  it('says that the bundled ffmpeg is used and offers to choose one, with no reset', () => {
    show(base);

    expect(screen.getByText('Using the bundled ffmpeg.')).toBeTruthy();
    expect(screen.queryByText('Use the bundled ffmpeg')).toBeNull();
    fireEvent.click(screen.getByText('Choose ffmpeg'));
    expect(choose).toHaveBeenCalled();
  });

  it('shows the path, the version and what the binary adds, and resets', () => {
    show({ ...base, path: '/u/ffmpeg', version: '7.0', added: ['aac', 'wmapro'] });

    expect(screen.getByText('Program: /u/ffmpeg')).toBeTruthy();
    expect(screen.getByText('Version 7.0')).toBeTruthy();
    expect(screen.getByText('Decoders it adds to the bundled ffmpeg: aac, wmapro')).toBeTruthy();
    fireEvent.click(screen.getByText('Use the bundled ffmpeg'));
    expect(reset).toHaveBeenCalled();
  });

  it('asks for a search and lists what it found, with a button for each usable program', () => {
    show(base, [
      { path: '/usr/bin/ffmpeg', version: '7.1', usable: true, added: ['aac'] },
      { path: '/old/ffmpeg', usable: false, reason: 'tooOld', added: [] },
    ]);

    fireEvent.click(screen.getByText('Look for installed ffmpeg'));
    expect(detect).toHaveBeenCalled();
    expect(screen.getByText(/Program: \/old\/ffmpeg · Not used: ffmpeg 6.1 or newer is needed/)).toBeTruthy();
    expect(screen.getAllByText('Use')).toHaveLength(1);
    fireEvent.click(screen.getByLabelText('Use the ffmpeg at /usr/bin/ffmpeg'));
    expect(chooseDetected).toHaveBeenCalledWith(0);
  });

  it('says that the search found nothing', () => {
    show(base, []);

    expect(screen.getByText('No other ffmpeg was found in PATH or the usual folders.')).toBeTruthy();
  });

  it('says why a binary is not used', () => {
    show({ ...base, path: '/u/ffmpeg', usable: false, reason: 'tooOld', detail: '5.1' });

    expect(screen.getByText('Not used: ffmpeg 6.1 or newer is needed, this is 5.1.')).toBeTruthy();
  });

  it('does not offer a reset for a path of the environment', () => {
    show({ ...base, path: '/env/ffmpeg', fromEnvironment: true });

    expect(screen.queryByText('Use the bundled ffmpeg')).toBeNull();
  });

  it('shows no runtime switch outside a Flatpak', () => {
    show(base);

    expect(screen.queryByText('Use the ffmpeg of the Flatpak runtime after the bundled one')).toBeNull();
  });

  it('shows the runtime switch with what it adds, and turns it off', () => {
    show({ ...base, runtime: { enabled: true, version: '7.1', usable: true, added: ['aac'] } });

    expect(screen.getByText('Decoders it adds to the bundled ffmpeg: aac')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Use the ffmpeg of the Flatpak runtime after the bundled one'));
    expect(setRuntime).toHaveBeenCalledWith(false);
  });

  it('says why the runtime is not used', () => {
    show({ ...base, runtime: { enabled: true, usable: false, reason: 'timeout', added: [] } });

    expect(screen.getByText('Not used: it took too long to answer.')).toBeTruthy();
  });

  it('lists the fallbacks and failures and clears them', () => {
    show({
      ...base,
      path: '/u/ffmpeg',
      records: [
        { codec: 'AAC', kind: 'fallback', count: 2, tracks: ['/a.m4a', '/b.m4a'], lastError: 'exit 1' },
        { codec: 'WMA', kind: 'failed', count: 1, tracks: ['/c.wma'] },
      ],
    });

    expect(screen.getByText(/AAC: 2 times the next decoder took over. Last: exit 1/)).toBeTruthy();
    expect(screen.getByText(/WMA: 1 times no decoder could decode it/)).toBeTruthy();
    fireEvent.click(screen.getByText('Clear this list'));
    expect(clearRecords).toHaveBeenCalled();
  });
});
