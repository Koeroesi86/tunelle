import { afterEach, describe, expect, it, vi } from 'vitest';
import { getImageTint, getTint } from './cover-tint';

const pixels = (...colors: number[][]) => Uint8ClampedArray.from(colors.flat());

describe('getTint', () => {
  it('takes the color of a uniform image', () => {
    expect(getTint(pixels([40, 20, 10, 255], [40, 20, 10, 255]))).toBe('rgb(40, 20, 10)');
  });

  it('darkens a bright image so white text stays readable', () => {
    expect(getTint(pixels([255, 255, 255, 255]))).toBe('rgb(71, 71, 71)');
  });

  it('lets a saturated color win over grey pixels', () => {
    const [red] = (getTint(pixels([200, 0, 0, 255], [100, 100, 100, 255], [100, 100, 100, 255])) ?? '').match(/\d+/g) ?? [];

    expect(Number(red)).toBeGreaterThan(Number(getTint(pixels([100, 100, 100, 255]))?.match(/\d+/)?.[0]));
  });

  it('ignores transparent pixels and gives nothing for an empty image', () => {
    expect(getTint(pixels([255, 0, 0, 0]))).toBeUndefined();
    expect(getTint(pixels())).toBeUndefined();
  });
});

describe('getImageTint', () => {
  /** The canvas the tint is read from, with the context it gives, as jsdom draws nothing */
  const giveContext = (getImageData?: () => { data: Uint8ClampedArray }) => {
    const canvas = { width: 0, height: 0 };
    const context = getImageData && { canvas, drawImage: vi.fn(), getImageData };
    vi.stubGlobal('document', { createElement: () => Object.assign(canvas, { getContext: () => context ?? null }) });
    return context;
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('takes the tint of the image drawn small', () => {
    const context = giveContext(() => ({ data: pixels([40, 20, 10, 255]) }));
    const image = new Image();

    expect(getImageTint(image)).toBe('rgb(40, 20, 10)');
    expect(context?.drawImage).toHaveBeenCalledWith(image, 0, 0, 16, 16);
    expect([context?.canvas.width, context?.canvas.height]).toEqual([16, 16]);
  });

  it('gives nothing without a 2d context', () => {
    giveContext();

    expect(getImageTint(new Image())).toBeUndefined();
  });

  it('gives nothing when the pixels may not be read', () => {
    giveContext(() => {
      throw new DOMException('tainted', 'SecurityError');
    });

    expect(getImageTint(new Image())).toBeUndefined();
  });
});
