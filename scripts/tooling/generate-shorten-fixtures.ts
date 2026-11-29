import { writeFileSync } from 'fs';
import { join } from 'path';
import { toShorten, toTone } from './shorten-file';

// ffmpeg has no Shorten encoder, so shorten-file.ts writes the sines. See e2e/fixtures/README.md
const folder = process.argv[2] ?? join(__dirname, '..', '..', 'e2e', 'fixtures', 'shorten');

writeFileSync(join(folder, '1-concert-a.shn'), toShorten(toTone(440)));
writeFileSync(join(folder, '2-octave-up.shn'), toShorten(toTone(880)));
