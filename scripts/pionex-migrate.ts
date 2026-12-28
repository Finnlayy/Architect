import '../loadEnv';
import { readFile } from 'node:fs/promises';
import { Pool, type PoolClient } from 'pg';

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is missing. No migration was attempted.');
  process.exitCode = 1;
} else {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  let connection: PoolClient | undefined;
  try {
    connection = await pool.connect();
    await connection.query('BEGIN');
    await connection.query(await readFile(new URL('./migrations/001-pionex.sql', import.meta.url), 'utf8'));
    await connection.query('COMMIT');
    console.log('Pionex migration 001 applied successfully.');
  } catch {
    await connection?.query('ROLLBACK').catch(() => {});
    console.error('Pionex migration failed. Check database connectivity and permissions (details suppressed to protect credentials).');
    process.exitCode = 1;
  } finally {
    connection?.release();
    await pool.end();
  }
}
