// Needs the real database: what migration 023 makes of rows that are there
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { migrate } from './migrate';
import executeQuery from './execute-query';

const migrationsPath = path.resolve(__dirname, '../../migrations');
const rowSchema = z.object({ source: z.string(), id: z.string() });
const serverTracks = ['jellyfin:a:1', 'plex:a:1', 'subsonic:a:1'];

describe('migration 023, the favourites of server tracks', () => {
  let database: DatabaseSync;
  let folder: string;
  const copy = (accept: (number: number) => boolean) =>
    readdirSync(migrationsPath)
      .filter((file) => accept(Number(file.slice(0, 3))))
      .forEach((file) => copyFileSync(path.join(migrationsPath, file), path.join(folder, file)));

  beforeEach(() => {
    database = new DatabaseSync(':memory:');
    folder = mkdtempSync(path.join(os.tmpdir(), 'tunelle-migration-favourites-'));
  });

  afterEach(() => {
    database.close();
    rmSync(folder, { recursive: true, force: true });
  });

  it('moves a server track saved as a local one to the source of its server, and leaves a file as it is', async () => {
    copy((number) => number <= 22);
    await migrate(database, folder);
    await Promise.all(
      [...serverTracks, '/music/plex: a.flac'].map((id) =>
        executeQuery(database, {
          query: `INSERT INTO favourites (source, kind, id, snapshot, added_at) VALUES ('local', 'track', ?, '{}', 1)`,
          variables: [id],
        })
      )
    );

    copy((number) => number === 23);
    await migrate(database, folder);

    expect(await executeQuery(database, { query: 'SELECT source, id FROM favourites ORDER BY id', variables: [] }, rowSchema)).toEqual([
      { source: 'local', id: '/music/plex: a.flac' },
      ...serverTracks.map((id) => ({ source: id.split(':')[0], id })),
    ]);
  });
});
