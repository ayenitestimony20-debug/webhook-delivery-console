import { pool } from '../db/pool.js';
import { migrate } from '../db/migrations.js';
import { env } from '../config/env.js';
import { generateApiKey } from '../modules/auth/api-key.js';

const [nameArg, slugArg] = process.argv.slice(2);
const name = nameArg?.trim();
const slug = slugArg?.trim().toLowerCase();

if (!name || !slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
  console.error('Usage: npm run bootstrap -- "Workspace name" workspace-slug');
  process.exit(1);
}

async function bootstrap() {
  await migrate();
  const client = await pool.connect();
  const publishKey = generateApiKey(env.API_KEY_PEPPER);
  const readKey = generateApiKey(env.API_KEY_PEPPER);
  const manageKey = generateApiKey(env.API_KEY_PEPPER);
  const dashboardKey = generateApiKey(env.API_KEY_PEPPER);

  try {
    await client.query('BEGIN');
    const workspace = await client.query<{ id: string }>(
      'INSERT INTO workspaces (name, slug) VALUES ($1, $2) RETURNING id',
      [name, slug]
    );
    const workspaceId = workspace.rows[0]!.id;
    const keys = [
      { label: 'Event publishing', key: publishKey, permissions: ['publish'] },
      { label: 'Read events and destinations', key: readKey, permissions: ['read'] },
      { label: 'Manage destinations', key: manageKey, permissions: ['manage'] },
      { label: 'Dashboard access', key: dashboardKey, permissions: ['publish', 'read', 'manage'] }
    ];

    for (const entry of keys) {
      await client.query(
        `INSERT INTO api_keys (workspace_id, label, key_prefix, key_hash, permissions)
         VALUES ($1, $2, $3, $4, $5)`,
        [workspaceId, entry.label, entry.key.prefix, entry.key.hash, entry.permissions]
      );
    }
    await client.query('COMMIT');

    console.log(`Workspace created: ${name} (${slug})`);
    console.log('Store these API keys now. They cannot be displayed again.');
    console.log(`PUBLISH_KEY=${publishKey.value}`);
    console.log(`READ_KEY=${readKey.value}`);
    console.log(`MANAGE_KEY=${manageKey.value}`);
    console.log(`DASHBOARD_KEY=${dashboardKey.value}`);
    console.log(`WORKSPACE_ID=${workspaceId}`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

bootstrap().catch(async (error: unknown) => {
  console.error('Workspace bootstrap failed', error);
  await pool.end();
  process.exitCode = 1;
});
