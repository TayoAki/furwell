import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.ts";

export type Db = ReturnType<typeof createDb>;

export function createDb(url: string) {
  const pool = new pg.Pool({
    connectionString: url,
    max: Number(process.env.DB_POOL_MAX ?? 10),
    // Railway's public proxy needs TLS; the private network (railway.internal) doesn't.
    ssl: /sslmode=require/.test(url) ? { rejectUnauthorized: false } : undefined,
  });
  return Object.assign(drizzle(pool, { schema }), { pool });
}
