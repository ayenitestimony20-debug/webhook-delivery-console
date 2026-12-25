import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { pool } from './pool.js';

const migrationName = '001_initial';
const migrationPath = fileURLToPath(new URL('./migrations/001_initial.sql', import.meta.url));

export async function migrate(): Promise<void> {
  const sql = await readFile(path.resolve(migrationPath), 'utf8');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('webhook-delivery-console:migrations'))");
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const applied = await client.query(
      'SELECT 1 FROM schema_migrations WHERE name = $1',
      [migrationName]
    );
    if (!applied.rowCount) {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [migrationName]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
