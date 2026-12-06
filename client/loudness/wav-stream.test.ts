import { describe, expect, it, vi } from 'vitest';
import { measureWav } from './wav-stream';

const header = (channels: number, sampleRate: number, bits: number, tag = 1, id = 'RIFF') => {
  const bytes = new DataView(new ArrayBuffer(44));
  [...id, ...'    ', ...'WAVE', ...'fmt '].forEach((char, index) => bytes.setUint8(index, char.charCodeAt(0)));
  bytes.setUint32(16, 16, true);
  bytes.setUint16(20, tag, true);
  bytes.setUint16(22, channels, true);
  bytes.setUint32(24, sampleRate, true);
  bytes.setUint16(34, bits, true);
  [...'data'].forEach((char, index) => bytes.setUint8(36 + index, char.charCodeAt(0)));
  return new Uint8Array(bytes.buffer);
};

const int16 = (values: number[]) => new Uint8Array(Int16Array.from(values).buffer);

/** An answer that gives the bytes in the chunks of the given sizes */
const answer = (bytes: Uint8Array, size: number) =>
  new Response(
    new ReadableStream<Uint8Array>({
      start: (controller) => {
        Array.from({ length: Math.ceil(bytes.length / size) }, (_, index) => bytes.slice(index * size, (index + 1) * size)).forEach((chunk) =>
          controller.enqueue(chunk)
        );
        controller.close();
      },
    })
  );

const concat = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((part) => Array.from(part)));

const tone = (seconds: number, rate: number) =>
  int16(Array.from({ length: seconds * rate }, (_, index) => Math.round(16384 * Math.sin((2 * Math.PI * 1000 * index) / rate))));

describe('measureWav', () => {
  it.each([[48000], [44100]])('measures a sine at its own rate of %i Hz, whatever the chunks are', async (rate) => {
    const bytes = concat(header(1, rate, 16), tone(2, rate));
    const whole = await measureWav(answer(bytes, bytes.length), vi.fn());
    const pieced = await measureWav(answer(bytes, 7), vi.fn());

    expect(whole).toMatchObject({ channels: 1, sampleRate: rate, peak: 0.5 });
    expect(pieced).toEqual(whole);
    // 400 ms blocks every 100 ms of 2 s
    expect(whole).toHaveProperty('energies.length', 17);
  });

  it('tells the progress for every chunk', async () => {
    const progress = vi.fn();
    const bytes = concat(header(1, 48000, 16), tone(1, 48000));
    await measureWav(answer(bytes, 10000), progress);

    expect(progress).toHaveBeenCalledTimes(Math.ceil(bytes.length / 10000));
  });

  it('reads 24 bit, 32 bit and float samples', async () => {
    const full24 = new Uint8Array([0xff, 0xff, 0x7f]);
    const full32 = new Uint8Array(Int32Array.of(2 ** 30).buffer);
    const float = new Uint8Array(Float32Array.of(0.25).buffer);
    const peaks = await Promise.all(
      [concat(header(1, 48000, 24), full24), concat(header(1, 48000, 32), full32), concat(header(1, 48000, 32, 3), float)].map((bytes) =>
        measureWav(answer(bytes, 100), vi.fn())
      )
    );

    expect(peaks.map((stats) => (typeof stats === 'string' ? stats : stats.peak))).toEqual([expect.closeTo(1, 5), 0.5, 0.25]);
  });

  it('reads the samples of two channels apart', async () => {
    const stats = await measureWav(answer(concat(header(2, 48000, 16), int16([16384, 0, -8192, 0])), 100), vi.fn());

    expect(stats).toMatchObject({ channels: 2, peak: 0.5 });
  });

  it('reads an RF64 header', async () => {
    const stats = await measureWav(answer(concat(header(1, 48000, 16, 1, 'RF64'), int16([1000])), 100), vi.fn());

    expect(stats).toMatchObject({ channels: 1 });
  });

  it('reads the format of an extensible header, as ffmpeg writes it for 24 bit', async () => {
    const plain = header(1, 88200, 24, 0xfffe);
    const extra = new Uint8Array(24);
    new DataView(extra.buffer).setUint16(0, 22, true);
    extra[8] = 1;
    const bytes = concat(plain.subarray(0, 36), extra, plain.subarray(36), new Uint8Array([0, 0, 0x40]));
    new DataView(bytes.buffer).setUint32(16, 40, true);

    expect(await measureWav(answer(bytes, 5), vi.fn())).toMatchObject({ channels: 1, peak: 0.5 });
  });

  it('skips a chunk before the data', async () => {
    const plain = header(1, 48000, 16);
    const junk = concat(new Uint8Array([...'JUNK'].map((char) => char.charCodeAt(0))), new Uint8Array([3, 0, 0, 0, 1, 2, 3, 0]));
    const bytes = concat(plain.subarray(0, 36), junk, plain.subarray(36), int16([1000]));

    expect(await measureWav(answer(bytes, 5), vi.fn())).toMatchObject({ channels: 1 });
  });

  it.each([
    ['a file that is no WAV', new TextEncoder().encode('ID3 and some more bytes of an mp3 file'), 'undecodable'],
    ['a format that the route does not serve', concat(header(1, 48000, 16, 2), int16([1])), 'undecodable'],
    ['a header that ends before its samples', header(1, 48000, 16).subarray(0, 36), 'unreadable'],
  ])('says %s is not measured', async (_, bytes, outcome) => {
    expect(await measureWav(answer(bytes, 100), vi.fn())).toBe(outcome);
  });

  it('says unreadable for an answer that fails or has no body', async () => {
    const failing = new Response(
      new ReadableStream<Uint8Array>({
        pull: (controller) => controller.error(new Error('drive gone')),
      })
    );

    expect(await measureWav(failing, vi.fn())).toBe('unreadable');
    expect(await measureWav(new Response(null), vi.fn())).toBe('unreadable');
  });

  it('cancels the body when it stops early', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ start: (controller) => controller.enqueue(new Uint8Array(100).fill(1)), cancel });

    expect(await measureWav(new Response(body), vi.fn())).toBe('undecodable');
    expect(cancel).toHaveBeenCalled();
  });

  it('reads a stream of many chunks without growing the stack', async () => {
    const bytes = concat(header(1, 8000, 16), int16(Array.from({ length: 20000 }, () => 1000)));

    expect(await measureWav(answer(bytes, 2), vi.fn())).toMatchObject({});
  });
});
