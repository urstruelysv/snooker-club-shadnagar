import { Pool, type PoolClient } from "pg";
let pool: Pool | undefined;
export function db() {
  if (!process.env.DATABASE_URL) throw new Error("Database is not configured");
  return (pool ??= new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 3,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 10000,
  }));
}
export async function transaction<T>(
  fn: (c: PoolClient) => Promise<T>,
): Promise<T> {
  const c = await db().connect();
  try {
    await c.query("BEGIN");
    const value = await fn(c);
    await c.query("COMMIT");
    return value;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
export class ClubError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
