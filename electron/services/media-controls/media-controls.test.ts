import { join } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMediaControls } from './media-controls';

const coverUrl = pathToFileURL(join(__dirname, 'cover 1.png')).href;
const track = { title: 'Song', artist: 'Artist', album: 'Album', duration: 200, coverUrl };
const playing = { track, playing: true, position: 5, seeked: false };
const idle = { track: undefined, playing: false, position: 0, seeked: false };

describe('createMediaControls', () => {
  const addon = { start: vi.fn(), update: vi.fn(), close: vi.fn() };
  const onCommand = vi.fn();
  const handle = Buffer.from('hwnd');
  let dlopen: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubEnv('TUNELLE_MEDIA_CONTROLS', '/addon/media-controls.node');
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
    dlopen = vi.spyOn(process, 'dlopen').mockImplementation((module) => {
      Object.assign(module, { exports: addon });
    });
    error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => vi.resetAllMocks());

  it('loads the addon only once there is a track, and hands it what plays', () => {
    const controls = createMediaControls(() => handle, onCommand);
    controls.update(idle);

    expect(dlopen).not.toHaveBeenCalled();

    controls.update(playing);
    controls.update({ ...playing, playing: false });

    expect(dlopen).toHaveBeenCalledOnce();
    expect(dlopen).toHaveBeenCalledWith(expect.anything(), '/addon/media-controls.node');
    expect(addon.start).toHaveBeenCalledOnce();
    expect(addon.start).toHaveBeenCalledWith(handle, expect.any(Function));
    expect(addon.update).toHaveBeenLastCalledWith({ ...track, playing: false, position: 5 });
  });

  it('gives Windows the path of the cover, not its address', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    createMediaControls(() => handle, onCommand).update(playing);

    expect(addon.update).toHaveBeenCalledWith(expect.objectContaining({ coverUrl: `file://${fileURLToPath(coverUrl)}` }));
  });

  it('takes the controls away without a track or on close, and brings them back with the next one', () => {
    const controls = createMediaControls(() => handle, onCommand);
    controls.close();
    controls.update(playing);
    controls.update(idle);
    controls.close();

    expect(addon.close).toHaveBeenCalledOnce();

    controls.update(playing);

    expect(addon.start).toHaveBeenCalledTimes(2);
    expect(dlopen).toHaveBeenCalledOnce();
  });

  it('passes on the commands it knows and logs the others', () => {
    createMediaControls(() => handle, onCommand).update(playing);
    const onEvent = addon.start.mock.calls[0][1];

    onEvent({ name: 'next' });
    onEvent({ name: 'seekTo', position: 3 });
    onEvent({ name: 'seekTo' });
    onEvent({ name: 'quit' });

    expect(onCommand.mock.calls).toEqual([[{ name: 'next' }], [{ name: 'seekTo', position: 3 }]]);
    expect(error).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      'does not load',
      () =>
        dlopen.mockImplementation(() => {
          throw new Error('no such file');
        }),
    ],
    ['is not the addon', () => dlopen.mockImplementation(() => undefined)],
    [
      'does not start',
      () =>
        addon.start.mockImplementation(() => {
          throw new Error('no window');
        }),
    ],
  ])('logs once and goes on where the addon %s', (_name, breakIt) => {
    breakIt();
    const controls = createMediaControls(() => handle, onCommand);

    controls.update(playing);
    controls.update(playing);
    controls.close();

    expect(error).toHaveBeenCalledOnce();
    expect(addon.update).not.toHaveBeenCalled();
    expect(addon.close).not.toHaveBeenCalled();
  });

  it('logs a failing update and close', () => {
    addon.update.mockImplementation(() => {
      throw new Error('cover');
    });
    addon.close.mockImplementation(() => {
      throw new Error('gone');
    });
    const controls = createMediaControls(() => handle, onCommand);

    controls.update(playing);
    controls.close();

    expect(error).toHaveBeenCalledTimes(2);
  });
});
