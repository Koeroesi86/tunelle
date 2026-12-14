import { afterEach, describe, expect, it } from 'vitest';
import { getBackend, setBackend } from '../backend/backend';
import { playsWithEngine } from './native-engine';

const detached = getBackend();

describe('playsWithEngine', () => {
  afterEach(() => setBackend(detached));

  it.each([
    [true, false, true],
    [false, false, false],
    [true, true, false],
    [false, true, false],
  ])('with the setting %s and the engine missing %s is %s', (setting, engineMissing, plays) => {
    setBackend({ ...detached, capabilities: { ...detached.capabilities, engineMissing } });

    expect(playsWithEngine(setting)).toBe(plays);
  });
});
