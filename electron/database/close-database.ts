import type { DatabaseSync as Database } from 'node:sqlite';

/** Closes the database; it resolves either way, as it runs while the app quits and there is nothing left to do about a failure */
const closeDatabase = (database: Database): Promise<void> =>
  new Promise((resolve) => {
    try {
      database.close();
    } catch (error) {
      console.error(error);
    }
    // the app quits next, and Electron ignores that while it is still emitting will-quit. See docs/app/database.md
    setImmediate(resolve);
  });

export default closeDatabase;
