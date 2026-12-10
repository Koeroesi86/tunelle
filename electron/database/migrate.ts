import fs from 'fs';
import { z } from 'zod';
import path from 'path';
import type { DatabaseSync as Database } from 'node:sqlite';
import executeQuery from './execute-query';
import { mapAsync } from '@shared/utils/map-async';

const migrationName = /^(\d+)-.+\.sql$/;

/** The library was last opened by a newer version of the app than this one, so its schema is not one this version knows */
export class NewerLibraryError extends Error {
  constructor(
    readonly libraryVersion: number,
    readonly appVersion: number
  ) {
    super(`The library is at version ${libraryVersion}, this app only knows version ${appVersion}`);
  }
}

type Migration = { file: string; version: number };

type MigrateOptions = {
  /** Called with the version of the library before any pending migration is applied, not when there is nothing to apply */
  beforeApply?: (currentVersion: number) => Promise<void>;
};

// only the names are read, the SQL of a migration that the library has seen is never opened
const listMigrations = (folder: string): Migration[] => {
  const files = fs.readdirSync(folder, 'utf8').filter((file) => file.endsWith('.sql'));

  const unnamed = files.find((file) => !Number(migrationName.exec(file)?.[1]));
  if (unnamed) throw new Error(`${unnamed} is not named like 004-name.sql with a number above 0`);

  const migrations = files.map((file) => ({ file, version: Number(migrationName.exec(file)?.[1]) })).sort((a, b) => a.version - b.version);

  const misplaced = migrations.find(({ version }, index) => version !== index + 1);
  if (misplaced)
    throw new Error(`${misplaced.file} is not named like 004-name.sql: the numbers start at 1, no number is skipped and no two migrations share one`);

  return migrations;
};

// a failed COMMIT may have ended the transaction already, the error of the migration is the one to report
const rollback = (database: Database) => {
  try {
    database.exec('ROLLBACK');
  } catch {
    return;
  }
};

// the version is stored with the data, so a failed migration leaves both as they were
const apply = async (database: Database, folder: string, { file, version }: Migration) => {
  const query = fs.readFileSync(path.resolve(folder, file), 'utf8');
  database.exec('BEGIN');
  try {
    database.exec(`${query}\n;\nPRAGMA user_version = ${version};`);
    database.exec('COMMIT');
  } catch (error) {
    rollback(database);
    throw error;
  }
};

/**
 * Applies the migrations of the folder that the database has not seen, each one once and in the order of their number
 * See docs/app/migrations.md
 */
export const migrate = async (database: Database, folder: string, { beforeApply }: MigrateOptions = {}) => {
  const [{ user_version: current }] = await executeQuery(database, { query: 'PRAGMA user_version', variables: [] }, z.object({ user_version: z.number() }));
  const migrations = listMigrations(folder);

  if (current > migrations.length) throw new NewerLibraryError(current, migrations.length);

  const pending = migrations.filter(({ version }) => version > current);
  if (pending.length === 0) return;

  await beforeApply?.(current);
  await mapAsync(pending, (migration) => apply(database, folder, migration));
};
