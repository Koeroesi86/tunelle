import { prettifyError, type ZodType, type z } from 'zod';
import type { DatabaseSync as Database, SQLInputValue } from 'node:sqlite';
import type { Query } from '@shared/types/library';
import { errorMessage } from '@shared/utils/error-message';

const isInt32 = (value: number) => (value | 0) === value;

// node:sqlite binds every number as REAL, so 5 would be stored as '5.0' in a TEXT column, and it refuses undefined and booleans
const toBinding = (value: unknown): SQLInputValue => {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return BigInt(value);
  if (typeof value === 'number') return isInt32(value) ? BigInt(value) : value;
  if (typeof value === 'string' || typeof value === 'bigint' || value instanceof Uint8Array) return value;
  throw new TypeError(`A ${typeof value} cannot be stored`);
};

// the rows of node:sqlite have no prototype, they are copied to plain objects
const run = (db: Database, query: Query) =>
  db
    .prepare(query.query)
    .all(...query.variables.map(toBinding))
    .map((row) => ({ ...row }));

// the statement runs at once, its result arrives in a later turn of the event loop. See docs/app/database.md
const all = (db: Database, query: Query) =>
  new Promise<unknown[]>((resolve, reject) => {
    try {
      setImmediate(resolve, run(db, query));
    } catch (error) {
      setImmediate(reject, errorMessage(error));
    }
  });

/** With a schema the rows are checked against it, a row of the wrong shape rejects with the fields that are wrong */
function executeQuery<S extends ZodType>(db: Database, query: Query, schema: S): Promise<z.output<S>[]>;
function executeQuery<T = unknown>(db: Database, query: Query): Promise<T[]>;
function executeQuery(db: Database, query: Query, schema?: ZodType): Promise<unknown[]> {
  return all(db, query).then((rows) =>
    rows.map((row) => {
      const result = schema?.safeParse(row) ?? { success: true as const, data: row };
      if (!result.success) throw new Error(`Unexpected row from "${query.query.trim().slice(0, 60)}":\n${prettifyError(result.error)}`);
      return result.data;
    })
  );
}

export default executeQuery;
