import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';

const pool = new Pool({
  host: process.env.POSTGRES_HOST,
  port: Number(process.env.POSTGRES_PORT),
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
  database: process.env.POSTGRES_DB,
});

// Keep private home keys and source lists out of logs, including during development.
export const db = drizzle(pool);

// A read-only transaction can share one consistent snapshot across queries.
export type HomeReader = Pick<typeof db, "select" | "execute">;
