import { describe, expect, it } from 'vitest';
import reducer from './reducer';

describe('missing decoders reducer', () => {
  it('starts without a codec', () => {
    expect(reducer(undefined, { type: 'UNKNOWN' })).toEqual({});
  });

  it('keeps the codecs that the main process names', () => {
    expect(reducer({}, { type: 'MISSING_DECODERS', payload: { codecs: { AAC: ['aac'] } } })).toEqual({ AAC: ['aac'] });
  });

  it('keeps the same object for an answer that did not change', () => {
    const state = { AAC: ['aac'] };

    expect(reducer(state, { type: 'MISSING_DECODERS', payload: { codecs: { AAC: ['aac'] } } })).toBe(state);
  });

  it('drops a codec that a decoder plays now', () => {
    expect(reducer({ AAC: ['aac'], DST: ['dst'] }, { type: 'MISSING_DECODERS', payload: { codecs: { DST: ['dst'] } } })).toEqual({ DST: ['dst'] });
  });
});
