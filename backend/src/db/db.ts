import pg from 'pg';

export interface QueryResult<R> {
  rows: R[];
  rowCount: number;
}

export interface Queryable {
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<R>>;
}

export interface Db extends Queryable {
  /** Runs fn inside a transaction (READ COMMITTED). Rolls back if fn throws. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

class PgDb implements Db {
  constructor(private readonly pool: pg.Pool) {}

  async query<R>(sql: string, params: unknown[] = []): Promise<QueryResult<R>> {
    const r = await this.pool.query(sql, params);
    return { rows: r.rows as R[], rowCount: r.rowCount ?? 0 };
  }

  async tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const q: Queryable = {
        query: async <R>(sql: string, params: unknown[] = []) => {
          const r = await client.query(sql, params);
          return { rows: r.rows as R[], rowCount: r.rowCount ?? 0 };
        },
      };
      const out = await fn(q);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

/** Embedded PostgreSQL (WASM) for tests and local QA. Same SQL dialect as production. */
class PgliteDb implements Db {
  // Serialise transactions: PGlite is single-connection.
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly lite: import('@electric-sql/pglite').PGlite) {}

  async query<R>(sql: string, params: unknown[] = []): Promise<QueryResult<R>> {
    await this.chain.catch(() => undefined);
    return this.raw<R>(sql, params);
  }

  private async raw<R>(sql: string, params: unknown[]): Promise<QueryResult<R>> {
    if (params.length === 0 && /;\s*\S/.test(sql)) {
      await this.lite.exec(sql);
      return { rows: [], rowCount: 0 };
    }
    const r = await this.lite.query<R>(sql, params);
    return { rows: r.rows, rowCount: r.rows.length > 0 ? r.rows.length : (r.affectedRows ?? 0) };
  }

  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> =>
      this.lite.transaction(async (t) => {
        const q: Queryable = {
          query: async <R>(sql: string, params: unknown[] = []) => {
            const r = await t.query<R>(sql, params);
            return { rows: r.rows, rowCount: r.rows.length > 0 ? r.rows.length : (r.affectedRows ?? 0) };
          },
        };
        return fn(q);
      });
    const p = this.chain.catch(() => undefined).then(run);
    this.chain = p;
    return p;
  }

  async close(): Promise<void> {
    await this.lite.close();
  }
}

export async function openDb(url: string): Promise<Db> {
  if (url.startsWith('pglite:')) {
    const { PGlite } = await import('@electric-sql/pglite');
    const target = url.slice('pglite:'.length);
    const parsers = { 1082: (v: string) => v };
    const lite = target === 'memory' ? new PGlite({ parsers }) : new PGlite(target, { parsers });
    await lite.waitReady;
    return new PgliteDb(lite);
  }
  // Timestamps come back as JS Dates; DATE stays a string so birth dates never shift by time zone.
  pg.types.setTypeParser(1082, (v: string) => v);
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  return new PgDb(pool);
}
