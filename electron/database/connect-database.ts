import { DatabaseSync } from 'node:sqlite';
import { errorMessage } from '@shared/utils/error-message';

// node:sqlite has other defaults than the library was written against. See docs/app/database.md
const options = { timeout: 1000, enableForeignKeyConstraints: false, enableDoubleQuotedStringLiterals: true };

function connectDatabase(libraryLocation: string): Promise<DatabaseSync> {
  return new Promise((resolve, reject) => {
    try {
      resolve(new DatabaseSync(libraryLocation, options));
    } catch (error) {
      reject(errorMessage(error));
    }
  });
}

export default connectDatabase;
