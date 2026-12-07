// Needs the real audio files: the codec names that the parser gives them, which a unit test can only assume
import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { parseFile } from 'music-metadata';
import readAudioFormat from './read-audio-format';
import { isDecodedCodec } from '../../utils/is-supported';

const fixtures = path.resolve(__dirname, '../../../e2e/fixtures');

const audio = /\.(flac|m4a|aac|mp3|mp2|ac3|opus|ogg|wav|w64|caf|aiff?|aifc|ape|wv|wma|mka|dsf|dff|shn)$/;

const files = fs.readdirSync(fixtures, { recursive: true, encoding: 'utf8' }).filter((file) => audio.test(file));

describe('the codec that the scan stores for a real file', () => {
  it.each(files)('is one that is decoded: %s', async (file) => {
    const { format } = await parseFile(path.join(fixtures, file)).catch(() => ({ format: undefined }));

    // what the parser can not read is named by ffprobe instead, see docs/app/decoded-formats.md
    const codec = format && readAudioFormat(format).codec;

    expect(!codec || isDecodedCodec(codec) ? 'decoded' : codec).toBe('decoded');
  });
});
