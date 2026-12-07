import { describe, expect, it } from 'vitest';
import { codecDecoders, missingDecoders } from './codec-decoders';

describe('missingDecoders', () => {
  it('lists every codec when no decoder is there', () => {
    expect(Object.keys(missingDecoders([]))).toEqual(Object.keys(codecDecoders));
  });

  it('leaves out a codec that one of its decoders plays', () => {
    const missing = missingDecoders(['mp3float', 'wmav2', 'flac']);

    expect(missing).not.toHaveProperty('MP3');
    expect(missing).not.toHaveProperty('WMA');
    expect(missing).not.toHaveProperty('FLAC');
    expect(missing.AAC).toEqual(['aac', 'aac_fixed']);
    expect(missing['E-AC-3']).toEqual(['eac3']);
    expect(missing.IMA4).toEqual(['adpcm_ima_qt']);
    expect(missing['WMA-VOICE']).toEqual(['wmavoice']);
    expect([missing.DTS, missing.TRUEHD, missing.MLP, missing['AMR-NB'], missing['AMR-WB']]).toEqual([['dca'], ['truehd'], ['mlp'], ['amrnb'], ['amrwb']]);
    expect([missing.TTA, missing.TAK, missing.MUSEPACK]).toEqual([['tta'], ['tak'], ['mpc7', 'mpc8']]);
  });

  it('is empty when every decoder is there', () => {
    expect(missingDecoders(Object.values(codecDecoders).flat())).toEqual({});
  });
});
