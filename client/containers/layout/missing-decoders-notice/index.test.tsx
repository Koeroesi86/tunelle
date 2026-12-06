import { afterEach, describe, expect, it, vi } from 'vitest';
import View from '../../../components/layout/missing-decoders-notice/MissingDecodersNotice';
import { propsOf, renderContainer } from '../../../test/render-container';
import Container from './index';

vi.mock('../../../components/layout/missing-decoders-notice/MissingDecodersNotice', () => ({ default: vi.fn(() => null) }));

describe('the container of MissingDecodersNotice', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gives the codecs that no decoder plays', () => {
    renderContainer(<Container />, (state) => ({ ...state, missingDecoders: { AAC: ['aac'], WMA: ['wmav2'] } }));

    expect(propsOf(View).codecs).toEqual(['AAC', 'WMA']);
  });

  it('opens the settings and scrolls to the tile of the custom ffmpeg once they are shown', () => {
    const scrollIntoView = vi.fn();
    const tile = Object.assign(document.createElement('section'), { id: 'custom-ffmpeg', scrollIntoView });
    document.body.append(tile);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => callback(0));
    const { sent } = renderContainer(<Container />);

    propsOf(View).openSettings();

    expect(sent()).toEqual([{ type: 'SET_TAB', payload: { tab: 'settings' } }]);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });
    tile.remove();
  });
});
