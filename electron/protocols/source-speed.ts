import { open } from 'fs/promises';
import { probeBytes, slowAfterMs, type SourceSpeed } from './decode-policy';

/** A mount can come and go, and a disk can wake up, so a measurement is not kept for the whole run */
export const speedKeptMs = 10 * 60 * 1000;

const volumes = new Map<number, { speed: SourceSpeed; measuredAt: number }>();

const timeRead = async (source: string) => {
  const started = Date.now();
  const handle = await open(source, 'r');
  await handle.read(Buffer.alloc(probeBytes), 0, probeBytes, 0).finally(() => handle.close());
  return Date.now() - started;
};

/** How fast the volume of the file answers, measured on a file of it and kept for `speedKeptMs`; a file that can not be read counts as slow. See docs/app/decoder-windowed.md */
export const sourceSpeed = async (source: string, volume: number): Promise<SourceSpeed> => {
  const known = volumes.get(volume);
  if (known && Date.now() - known.measuredAt < speedKeptMs) return known.speed;
  const speed = await timeRead(source).then(
    (elapsed): SourceSpeed => (elapsed > slowAfterMs ? 'slow' : 'fast'),
    () => 'slow' as const
  );
  volumes.set(volume, { speed, measuredAt: Date.now() });
  return speed;
};
