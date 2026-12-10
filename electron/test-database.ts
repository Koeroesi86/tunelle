import type { DatabaseSync } from 'node:sqlite';
import path from 'path';
import connectDatabase from './database/connect-database';
import { migrate } from './database/migrate';

const migrationsPath = path.resolve(__dirname, '../migrations');

/** Database with all migrations applied: in memory, or in the file a test gives to open it again later */
export const createTestDatabase = (location = ':memory:'): Promise<DatabaseSync> =>
  connectDatabase(location).then((database) => migrate(database, migrationsPath).then(() => database));
