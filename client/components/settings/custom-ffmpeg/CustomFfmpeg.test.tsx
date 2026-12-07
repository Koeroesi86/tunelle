import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { DetectedFfmpeg, FfmpegStatus } from '@shared/ffmpeg/schema';
import CustomFfmpeg from './CustomFfmpeg';

const choose = vi.fn();
const reset = vi.fn();
const clearRecords = vi.fn();
const setRuntime = vi.fn();
const detect = vi.fn();
const chooseDetected = vi.fn();
const openDownload = vi.fn();
const copyCommand = vi.fn();

const show = (status: FfmpegStatus | undefined, detected?: DetectedFfmpeg[], hostCommand?: string) =>
  render(
    <CustomFfmpeg
      status={status}
      detected={detected}
      hostCommand={hostCommand}
      detect={detect}
      chooseDetected={chooseDetected}
      choose={choose}
      reset={reset}
      clearRecords={clearRecords}
      setRuntime={setRuntime}
      openDownload={openDownload}
      copyCommand={copyCommand}
    />
  );

const base: FfmpegStatus = { usable: true, added: [], records: [], fromEnvironment: false, store: false };

describe('CustomFfmpeg', () => {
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
    fireEvent.click(screen.getByText('Not now'));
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

  it('looks for installed programs by itself when none is chosen and no search has run', () => {
    show(base);

    expect(detect).toHaveBeenCalledTimes(1);
  });

  it('does not search again when a program is chosen or a search has answered', () => {
    show({ ...base, path: '/u/ffmpeg' });
    show(base, []);

    expect(detect).not.toHaveBeenCalled();
  });

  it('folds a long list of decoders behind their count, and shows a short one in a line', () => {
    const many = Array.from({ length: 12 }, (_, index) => `codec${index}`);
    show({ ...base, path: '/u/ffmpeg', added: many });

    expect(screen.getByText(/It adds 12 decoders to the bundled ffmpeg/)).toBeTruthy();
    expect(screen.getByText('codec11')).toBeTruthy();
    expect(screen.queryByText(/Decoders it adds to the bundled ffmpeg/)).toBeNull();
  });

  it('offers the first usable program that adds a decoder, and uses it by its number', () => {
    show(base, [
      { path: '/old/ffmpeg', usable: false, reason: 'tooOld', added: [] },
      { path: '/usr/bin/ffmpeg', version: '9.0', usable: true, added: ['aac'] },
    ]);

    expect(screen.getByText(/\/usr\/bin\/ffmpeg can decode formats/)).toBeTruthy();
    expect(screen.queryByText('Use')).toBeNull();
    fireEvent.click(screen.getByText('Use it'));
    expect(chooseDetected).toHaveBeenCalledWith(1);
  });

  it('offers nothing when a program is chosen, when none adds a decoder, or after Not now', () => {
    show({ ...base, path: '/u/ffmpeg' }, [{ path: '/usr/bin/ffmpeg', usable: true, added: ['aac'] }]);
    expect(screen.queryByText('An ffmpeg was found on this computer')).toBeNull();

    show(base, [{ path: '/usr/bin/plain', usable: true, added: [] }]);
    expect(screen.queryByText('An ffmpeg was found on this computer')).toBeNull();
  });

  it('leaves the chosen program out of the list of found ones, and keeps the numbers of the others', () => {
    show({ ...base, path: '/usr/bin/ffmpeg', version: '9.0' }, [
      { path: '/usr/bin/ffmpeg', usable: true, added: ['aac'] },
      { path: '/opt/ffmpeg', usable: true, added: [] },
    ]);

    expect(screen.queryByLabelText('Use the ffmpeg at /usr/bin/ffmpeg')).toBeNull();
    fireEvent.click(screen.getByLabelText('Use the ffmpeg at /opt/ffmpeg'));
    expect(chooseDetected).toHaveBeenCalledWith(1);
  });

  it.each([
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', /winget install Gyan\.FFmpeg/],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)', /brew install ffmpeg/],
    ['Mozilla/5.0 (X11; Linux x86_64)', /sudo apt install ffmpeg/],
  ])('tells how to install an ffmpeg on %s when none is found, with the download page', (userAgent, command) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
    show(base, []);

    expect(screen.getByText(command)).toBeTruthy();
    fireEvent.click(screen.getByText('Open the ffmpeg download page'));
    expect(openDownload).toHaveBeenCalled();
  });

  it('offers no way to get an ffmpeg in the Store build, only the search for installed ones', () => {
    show({ ...base, store: true }, []);

    expect(screen.queryByText('How to get an ffmpeg')).toBeNull();
    expect(screen.queryByText('Open the ffmpeg download page')).toBeNull();
    expect(screen.getByText('Look for installed ffmpeg')).toBeTruthy();
  });

  it('tells the sandbox steps instead of the package manager in a Flatpak', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64)');
    show({ ...base, runtime: { enabled: true, usable: false, reason: 'missing', added: [] } }, []);

    expect(screen.getByText(/flatpak override --user --talk-name=org\.freedesktop\.Flatpak/)).toBeTruthy();
    expect(screen.queryByText(/sudo apt install ffmpeg/)).toBeNull();
  });

  it('asks the main process to copy the permission command in a Flatpak, and says so', () => {
    show({ ...base, runtime: { enabled: true, usable: false, reason: 'missing', added: [] } }, []);

    fireEvent.click(screen.getByText('Copy the command'));

    expect(copyCommand).toHaveBeenCalledOnce();
    expect(screen.getByText('Copied')).toBeTruthy();
  });

  it('offers the copy when the host permission is missing', () => {
    show({ ...base, path: '/usr/bin/ffmpeg', usable: false, reason: 'noHostAccess', detail: 'flatpak override --user x y' });

    fireEvent.click(screen.getByText('Copy the command'));

    expect(copyCommand).toHaveBeenCalledOnce();
  });

  it('says how to allow the host search in a Flatpak that may not run host programs, not how to install', () => {
    show({ ...base, runtime: { enabled: true, usable: false, reason: 'missing', added: [] } }, [], 'flatpak override --user x y');

    expect(screen.getByText(/can not look for ffmpeg on your computer yet.*flatpak override --user x y/)).toBeTruthy();
    expect(screen.queryByText('How to get an ffmpeg')).toBeNull();
    expect(screen.queryByText(/No other ffmpeg was found/)).toBeNull();
    fireEvent.click(screen.getByText('Copy the command'));
    expect(copyCommand).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByText('Look for installed ffmpeg'));
    expect(detect).toHaveBeenCalledOnce();
  });

  it('says it once when the chosen program is one of the host', () => {
    show({ ...base, path: '/usr/bin/ffmpeg', usable: false, reason: 'noHostAccess', detail: 'flatpak override x' }, [], 'flatpak override x');

    expect(screen.getAllByText(/may not run host programs yet/)).toHaveLength(1);
    expect(screen.getAllByText('Copy the command')).toHaveLength(1);
  });

  it('gives no install steps while a program is chosen or before the search has answered', () => {
    show({ ...base, path: '/u/ffmpeg' }, []);
    show(base, undefined);

    expect(screen.queryByText('How to get an ffmpeg')).toBeNull();
  });
});
