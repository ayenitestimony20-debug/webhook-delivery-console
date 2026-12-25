import { randomUUID } from 'node:crypto';
import { pool } from '../db/pool.js';
import { deliveryQueue } from '../queue/delivery-queue.js';

const workerId = randomUUID();

async function recoverExpiredLeases(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const expired = await client.query<{ id: string; workspace_id: string; attempt_count: number; max_attempts: number }>(
      `SELECT id, workspace_id, attempt_count, max_attempts
       FROM deliveries
       WHERE status = 'delivering' AND lease_expires_at < now()
       LIMIT 50
       FOR UPDATE SKIP LOCKED`
    );

    if (expired.rows.length > 0) {
      const ids = expired.rows.map((row) => row.id);
      await client.query(
        `UPDATE delivery_attempts attempt
         SET finished_at = now(), error_code = 'WORKER_LEASE_EXPIRED'
         FROM deliveries delivery
         WHERE attempt.workspace_id = delivery.workspace_id
           AND attempt.delivery_id = delivery.id
           AND attempt.attempt_number = delivery.attempt_count
           AND attempt.finished_at IS NULL
           AND delivery.id = ANY($1::uuid[])`,
        [ids]
      );
      await client.query(
        `UPDATE deliveries
         SET status = CASE WHEN attempt_count >= max_attempts THEN 'dead_letter' ELSE 'retry_wait' END,
             next_attempt_at = now(), lease_expires_at = NULL,
             last_error_code = 'WORKER_LEASE_EXPIRED', updated_at = now()
         WHERE id = ANY($1::uuid[])`,
        [ids]
      );
      const retryIds = expired.rows
        .filter((delivery) => delivery.attempt_count < delivery.max_attempts)
        .map((delivery) => delivery.id);
      if (retryIds.length > 0) {
        await client.query(
          `UPDATE outbox_messages
           SET published_at = NULL, available_at = now(), locked_until = NULL,
               locked_by = NULL, last_error = 'Worker lease expired; delivery requeued.'
           WHERE delivery_id = ANY($1::uuid[])`,
          [retryIds]
        );
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function dispatchBatch(): Promise<void> {
  await recoverExpiredLeases();
  const client = await pool.connect();
  let messages: Array<{ id: string; workspace_id: string; delivery_id: string; publish_attempts: number }> = [];

  try {
    await client.query('BEGIN');
    const claimed = await client.query<{ id: string; workspace_id: string; delivery_id: string; publish_attempts: number }>(
      `WITH batch AS (
         SELECT id
         FROM outbox_messages
         WHERE published_at IS NULL
           AND available_at <= now()
           AND (locked_until IS NULL OR locked_until < now())
         ORDER BY available_at, created_at
         LIMIT 25
         FOR UPDATE SKIP LOCKED
       )
       UPDATE outbox_messages message
       SET locked_by = $1,
           locked_until = now() + interval '30 seconds',
           publish_attempts = message.publish_attempts + 1
       FROM batch
       WHERE message.id = batch.id
       RETURNING message.id, message.workspace_id, message.delivery_id, message.publish_attempts`,
      [workerId]
    );
    messages = claimed.rows;
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  for (const message of messages) {
    try {
      await deliveryQueue.add(
        'deliver',
        { workspaceId: message.workspace_id, deliveryId: message.delivery_id },
        { jobId: `${message.delivery_id}-${message.publish_attempts}` }
      );
      await pool.query(
        `UPDATE outbox_messages
         SET published_at = now(), locked_until = NULL, locked_by = NULL, last_error = NULL
         WHERE id = $1 AND locked_by = $2`,
        [message.id, workerId]
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 500) : 'Queue publish failed';
      await pool.query(
        `UPDATE outbox_messages
         SET locked_until = NULL, locked_by = NULL,
             available_at = now() + interval '5 seconds', last_error = $3
         WHERE id = $1 AND locked_by = $2`,
        [message.id, workerId, reason]
      );
    }
  }
}

export function startOutboxDispatcher() {
  let stopped = false;
  let running = false;

  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try {
      await dispatchBatch();
    } catch (error) {
      console.error('Outbox dispatch failed', error);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => void tick(), 1_000);
  void tick();

  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      while (running) await new Promise((resolve) => setTimeout(resolve, 25));
      await deliveryQueue.close();
    }
  };
}
