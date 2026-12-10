// Needs the real database: the copy that SQLite writes holds the data
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { backupLibrary, backupLocation } from './backup-library';
import executeQuery from './execute-query';

const query = <T>(database: DatabaseSync, sql: string) => executeQuery<T>(database, { query: sql, variables: [] });

describe('backupLibrary', () => {
  let folder: string;
  let location: string;
  let database: DatabaseSync;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'tunelle-backup-'));
    location = join(folder, 'library.sqlite');
    database = new DatabaseSync(location);
  });

  afterEach(async () => {
    database.close();
    await rm(folder, { recursive: true, force: true });
  });

  it('copies the library with its data to a file named after the version', async () => {
    await query(database, 'CREATE TABLE library (title TEXT)');
    await query(database, `INSERT INTO library VALUES ('A')`);

    await backupLibrary(database, location, 3);

    const copy = new DatabaseSync(backupLocation(location, 3));
    await expect(query(copy, 'SELECT title FROM library')).resolves.toEqual([{ title: 'A' }]);
    copy.close();
  });

  it('replaces the copy that an earlier try left for the same version', async () => {
    await query(database, `CREATE TABLE library (title TEXT)`);
    await backupLibrary(database, location, 3);
    await query(database, `INSERT INTO library VALUES ('B')`);

    await backupLibrary(database, location, 3);

    const copy = new DatabaseSync(backupLocation(location, 3));
    await expect(query(copy, 'SELECT title FROM library')).resolves.toEqual([{ title: 'B' }]);
    copy.close();
  });

  it('does not copy a new library that has no table', async () => {
    await backupLibrary(database, location, 0);

    await expect(writeFile(backupLocation(location, 0), '', { flag: 'wx' })).resolves.toBeUndefined();
  });
});
