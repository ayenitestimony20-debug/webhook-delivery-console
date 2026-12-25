import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

test('event API persists events, creates outbox work and enforces workspace boundaries', {
  skip: process.env.RUN_DB_TESTS !== '1'
}, async () => {
  const [{ createApp }, { migrate }, { pool }, { env }, { generateApiKey },
    { encryptEndpointSecret }, { healthRedis, producerRedis, workerRedis }] = await Promise.all([
    import('../../src/app.ts'),
    import('../../src/db/migrations.ts'),
    import('../../src/db/pool.ts'),
    import('../../src/config/env.ts'),
    import('../../src/modules/auth/api-key.ts'),
    import('../../src/modules/destinations/secret-vault.ts'),
    import('../../src/queue/redis.ts')
  ]);
  await migrate();

  const suffix = randomUUID();
  const workspaceSlug = `test-${suffix.slice(0, 12)}`;
  const publishKey = generateApiKey(env.API_KEY_PEPPER);
  const readKey = generateApiKey(env.API_KEY_PEPPER);
  const otherReadKey = generateApiKey(env.API_KEY_PEPPER);
  const encryptedSecret = encryptEndpointSecret(
    'integration-test-signing-secret-long-enough',
    env.ENDPOINT_SECRET_ENCRYPTION_KEY
  );

  const workspaceResult = await pool.query<{ id: string }>(
    'INSERT INTO workspaces (name, slug) VALUES ($1, $2) RETURNING id',
    [`Integration ${suffix.slice(0, 8)}`, workspaceSlug]
  );
  const workspaceId = workspaceResult.rows[0]!.id;
  const otherWorkspaceResult = await pool.query<{ id: string }>(
    'INSERT INTO workspaces (name, slug) VALUES ($1, $2) RETURNING id',
    [`Other ${suffix.slice(0, 8)}`, `${workspaceSlug}-other`]
  );
  const otherWorkspaceId = otherWorkspaceResult.rows[0]!.id;

  await pool.query(
    `INSERT INTO api_keys (workspace_id, label, key_prefix, key_hash, permissions)
     VALUES
       ($1, 'Publisher', $2, $3, ARRAY['publish']),
       ($1, 'Reader', $4, $5, ARRAY['read']),
       ($6, 'Other workspace reader', $7, $8, ARRAY['read'])`,
    [workspaceId, publishKey.prefix, publishKey.hash, readKey.prefix, readKey.hash,
      otherWorkspaceId, otherReadKey.prefix, otherReadKey.hash]
  );

  await pool.query(
    `INSERT INTO destinations (
       workspace_id, name, url, secret_ciphertext, secret_iv, secret_auth_tag, event_types
     ) VALUES ($1, 'Test receiver', 'https://receiver.example.com/webhooks', $2, $3, $4, ARRAY['order.created'])`,
    [workspaceId, encryptedSecret.ciphertext, encryptedSecret.iv, encryptedSecret.authTag]
  );

  const server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind to a TCP port.');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const body = { type: 'order.created', data: { orderId: '8472', total: 12500 } };
    const headers = {
      Authorization: `Bearer ${publishKey.value}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': `order-${suffix}`
    };

    const first = await fetch(`${baseUrl}/v1/events`, {
      method: 'POST', headers, body: JSON.stringify(body)
    });
    assert.equal(first.status, 202);
    const accepted = await first.json() as { id: string; deliveriesCreated: number; replayed: boolean };
    assert.equal(accepted.deliveriesCreated, 1);
    assert.equal(accepted.replayed, false);

    const duplicate = await fetch(`${baseUrl}/v1/events`, {
      method: 'POST', headers, body: JSON.stringify(body)
    });
    assert.equal(duplicate.status, 200);
    const replay = await duplicate.json() as { id: string; replayed: boolean };
    assert.equal(replay.id, accepted.id);
    assert.equal(replay.replayed, true);

    const conflictingReplay = await fetch(`${baseUrl}/v1/events`, {
      method: 'POST', headers, body: JSON.stringify({ type: 'order.created', data: { orderId: '9999' } })
    });
    assert.equal(conflictingReplay.status, 409);

    const eventRead = await fetch(`${baseUrl}/v1/events/${accepted.id}`, {
      headers: { Authorization: `Bearer ${readKey.value}` }
    });
    assert.equal(eventRead.status, 200);
    const summary = await eventRead.json() as { deliveries: Array<{ id: string; status: string }> };
    assert.equal(summary.deliveries.length, 1);
    assert.equal(summary.deliveries[0]?.status, 'queued');

    const identity = await fetch(`${baseUrl}/v1/keys/me`, {
      headers: { Authorization: `Bearer ${readKey.value}` }
    });
    assert.equal(identity.status, 200);
    const identityData = await identity.json() as { workspace: { slug: string }; permissions: string[] };
    assert.equal(identityData.workspace.slug, workspaceSlug);
    assert.deepEqual(identityData.permissions, ['read']);

    const secondEvent = await fetch(`${baseUrl}/v1/events`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${publishKey.value}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `second-${suffix}`
      },
      body: JSON.stringify({ type: 'order.created', data: { orderId: '8473', total: 15000 } })
    });
    assert.equal(secondEvent.status, 202);

    const firstPage = await fetch(`${baseUrl}/v1/events?limit=1`, {
      headers: { Authorization: `Bearer ${readKey.value}` }
    });
    assert.equal(firstPage.status, 200);
    const pageOne = await firstPage.json() as { events: Array<{ id: string }>; nextCursor: string | null };
    assert.equal(pageOne.events.length, 1);
    assert.ok(pageOne.nextCursor);

    const secondPage = await fetch(`${baseUrl}/v1/events?limit=1&cursor=${encodeURIComponent(pageOne.nextCursor!)}`, {
      headers: { Authorization: `Bearer ${readKey.value}` }
    });
    assert.equal(secondPage.status, 200);
    const pageTwo = await secondPage.json() as { events: Array<{ id: string }>; nextCursor: string | null };
    assert.equal(pageTwo.events.length, 1);
    assert.notEqual(pageOne.events[0]?.id, pageTwo.events[0]?.id);

    const attempts = await fetch(`${baseUrl}/v1/deliveries/${summary.deliveries[0]!.id}/attempts`, {
      headers: { Authorization: `Bearer ${readKey.value}` }
    });
    assert.equal(attempts.status, 200);
    const attemptData = await attempts.json() as { attempts: unknown[] };
    assert.deepEqual(attemptData.attempts, []);

    const foreignAttempts = await fetch(`${baseUrl}/v1/deliveries/${summary.deliveries[0]!.id}/attempts`, {
      headers: { Authorization: `Bearer ${otherReadKey.value}` }
    });
    assert.equal(foreignAttempts.status, 404);

    const dashboard = await fetch(baseUrl);
    assert.equal(dashboard.status, 200);
    assert.match(dashboard.headers.get('content-type') ?? '', /text\/html/);

    const crossWorkspaceRead = await fetch(`${baseUrl}/v1/events/${accepted.id}`, {
      headers: { Authorization: `Bearer ${otherReadKey.value}` }
    });
    assert.equal(crossWorkspaceRead.status, 404);

    const outbox = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM outbox_messages WHERE workspace_id = $1',
      [workspaceId]
    );
    assert.equal(Number(outbox.rows[0]!.count), 2);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    await pool.query('DELETE FROM workspaces WHERE id = ANY($1::uuid[])', [[workspaceId, otherWorkspaceId]]);
    await pool.end();
    healthRedis.disconnect();
    producerRedis.disconnect();
    workerRedis.disconnect();
  }
});
