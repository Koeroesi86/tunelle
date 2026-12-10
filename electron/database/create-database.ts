import path from 'path';
import type { DatabaseSync as Database } from 'node:sqlite';
import connectDatabase from './connect-database';
import closeDatabase from './close-database';
import { migrate } from './migrate';
import { backupLibrary } from './backup-library';
import backfillSortKeys from './backfill-sort-keys';

const migrationsPath = path.resolve(__dirname, '../../../migrations');

// a library that cannot be set up is closed before the app exits
const createDatabase = (libraryLocation: string): Promise<Database> =>
  connectDatabase(libraryLocation).then((database) =>
    migrate(database, migrationsPath, { beforeApply: (version) => backupLibrary(database, libraryLocation, version) })
      .then(() => backfillSortKeys(database))
      .then(() => database)
      .catch((error) => closeDatabase(database).then(() => Promise.reject(error)))
  );

export default createDatabase;
