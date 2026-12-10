import { describe, expect, it } from 'vitest';
import connectDatabase from './connect-database';
import executeQuery from './execute-query';

describe('connectDatabase', () => {
  it('resolves with a usable database', async () => {
    const database = await connectDatabase(':memory:');

    await expect(executeQuery(database, { query: 'SELECT 1 AS value', variables: [] })).resolves.toEqual([{ value: 1 }]);
    database.close();
  });

  it('answers a query in a later turn of the event loop, so events are handled between queries', async () => {
    const database = await connectDatabase(':memory:');
    const order: string[] = [];
    setImmediate(() => order.push('event'));

    await executeQuery(database, { query: 'SELECT 1', variables: [] }).then(() => order.push('result'));

    expect(order).toEqual(['event', 'result']);
    database.close();
  });

  it('rejects with the error message when the database cannot be opened', async () => {
    await expect(connectDatabase('/nonexistent-directory/library.db')).rejects.toMatch(/unable to open database file/);
  });
});
