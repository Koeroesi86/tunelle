// Needs the real database: what migration 024 makes of rows that are there
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { migrate } from './migrate';
import executeQuery from './execute-query';

const migrationsPath = path.resolve(__dirname, '../../migrations');
const rowSchema = z.object({ path: z.string(), codec: z.string() });

describe('migration 024, the name of MP4 AAC', () => {
  let database: DatabaseSync;
  let folder: string;
  const copy = (accept: (number: number) => boolean) =>
    readdirSync(migrationsPath)
      .filter((file) => accept(Number(file.slice(0, 3))))
      .forEach((file) => copyFileSync(path.join(migrationsPath, file), path.join(folder, file)));

  beforeEach(() => {
    database = new DatabaseSync(':memory:');
    folder = mkdtempSync(path.join(os.tmpdir(), 'tunelle-migration-aac-'));
  });

  afterEach(() => {
    database.close();
    rmSync(folder, { recursive: true, force: true });
  });

  it('names a stored MP4 AAC track AAC, and leaves the other codecs', async () => {
    copy((number) => number <= 23);
    await migrate(database, folder);
    await Promise.all(
      [
        ['/music/a.m4a', 'MPEG-4/AAC'],
        ['/music/b.m4a', 'ALAC'],
      ].map((variables) => executeQuery(database, { query: 'INSERT INTO library (path, codec) VALUES (?, ?)', variables }))
    );

    copy((number) => number === 24);
    await migrate(database, folder);

    expect(await executeQuery(database, { query: 'SELECT path, codec FROM library ORDER BY path', variables: [] }, rowSchema)).toEqual([
      { path: '/music/a.m4a', codec: 'AAC' },
      { path: '/music/b.m4a', codec: 'ALAC' },
    ]);
  });
});
