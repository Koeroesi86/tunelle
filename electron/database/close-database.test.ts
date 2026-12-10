import { describe, expect, it, vi } from 'vitest';
import closeDatabase from './close-database';
import connectDatabase from './connect-database';
import executeQuery from './execute-query';

describe('closeDatabase', () => {
  it('closes the database, so it can not be queried any more', async () => {
    const database = await connectDatabase(':memory:');

    await closeDatabase(database);

    await expect(executeQuery(database, { query: 'SELECT 1', variables: [] })).rejects.toBeDefined();
  });

  // Electron ignores an app.quit() that is asked for while it is still emitting will-quit
  it('resolves in a later turn of the event loop', async () => {
    const database = await connectDatabase(':memory:');
    const resolved = vi.fn();

    const closing = closeDatabase(database).then(resolved);
    await new Promise<void>((done) => process.nextTick(done));

    expect(resolved).not.toHaveBeenCalled();
    await closing;
  });

  it('resolves when the database is closed already', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const database = await connectDatabase(':memory:');
    await closeDatabase(database);

    await expect(closeDatabase(database)).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledWith(expect.objectContaining({ message: 'database is not open' }));
  });
});
