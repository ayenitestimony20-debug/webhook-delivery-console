import { Worker } from 'bullmq';
import { pool } from '../db/pool.js';
import { env } from '../config/env.js';
import { workerRedis } from '../queue/redis.js';
import { DELIVERY_QUEUE, type DeliveryJob } from '../queue/delivery-queue.js';
import { decryptEndpointSecret } from '../modules/destinations/secret-vault.js';
import { resolvePublicDestination } from '../modules/destinations/url-policy.js';
import { sendWebhook } from '../modules/delivery/http-client.js';
import { calculateNextAttemptAt, isRetryableFailure, type DeliveryFailure } from '../modules/delivery/retry-policy.js';
import { assertDeliveryTransition, type DeliveryStatus } from '../modules/delivery/state-machine.js';

interface ClaimedDelivery {
  attemptId: string;
  attemptNumber: number;
  maxAttempts: number;
  eventId: string;
  eventType: string;
  payload: Record<string, unknown>;
  destinationUrl: string;
  secretCiphertext: Buffer;
  secretIv: Buffer;
  secretAuthTag: Buffer;
  timeoutMs: number;
}

async function claimDelivery(workspaceId: string, deliveryId: string): Promise<ClaimedDelivery | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query<{
      id: string;
      status: string;
      attempt_count: number;
      max_attempts: number;
      next_attempt_at: Date;
      event_id: string;
      event_type: string;
      payload: Record<string, unknown>;
      destination_url: string;
      secret_ciphertext: Buffer;
      secret_iv: Buffer;
      secret_auth_tag: Buffer;
      timeout_ms: number;
    }>(
      `SELECT d.id, d.status, d.attempt_count, d.max_attempts, d.next_attempt_at,
              d.event_id, e.event_type, e.payload,
              destination.url AS destination_url,
              destination.secret_ciphertext, destination.secret_iv, destination.secret_auth_tag,
              destination.timeout_ms
       FROM deliveries d
       JOIN events e ON e.workspace_id = d.workspace_id AND e.id = d.event_id
       JOIN destinations destination ON destination.workspace_id = d.workspace_id AND destination.id = d.destination_id
       WHERE d.workspace_id = $1 AND d.id = $2
       FOR UPDATE OF d`,
      [workspaceId, deliveryId]
    );
    const delivery = result.rows[0];
    if (!delivery || !['queued', 'retry_wait'].includes(delivery.status) || delivery.next_attempt_at > new Date()) {
      await client.query('COMMIT');
      return null;
    }

    if (delivery.attempt_count >= delivery.max_attempts) {
      await client.query(
        `UPDATE deliveries
         SET status = 'dead_letter', lease_expires_at = NULL,
             last_error_code = 'MAX_ATTEMPTS_REACHED', updated_at = now()
         WHERE workspace_id = $1 AND id = $2`,
        [workspaceId, deliveryId]
      );
      await client.query('COMMIT');
      return null;
    }

    assertDeliveryTransition(delivery.status as DeliveryStatus, 'delivering');
    await client.query(
      `UPDATE deliveries
       SET status = 'delivering', attempt_count = attempt_count + 1,
           lease_expires_at = now() + interval '90 seconds', updated_at = now()
       WHERE workspace_id = $1 AND id = $2`,
      [workspaceId, deliveryId]
    );
    const attemptNumber = delivery.attempt_count + 1;
    const attempt = await client.query<{ id: string }>(
      `INSERT INTO delivery_attempts (workspace_id, delivery_id, attempt_number)
       VALUES ($1, $2, $3)
       RETURNING id`,
      [workspaceId, deliveryId, attemptNumber]
    );
    await client.query('COMMIT');

    return {
      attemptId: attempt.rows[0]!.id,
      attemptNumber,
      maxAttempts: delivery.max_attempts,
      eventId: delivery.event_id,
      eventType: delivery.event_type,
      payload: delivery.payload,
      destinationUrl: delivery.destination_url,
      secretCiphertext: delivery.secret_ciphertext,
      secretIv: delivery.secret_iv,
      secretAuthTag: delivery.secret_auth_tag,
      timeoutMs: delivery.timeout_ms
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function finishDelivery(input: {
  workspaceId: string;
  deliveryId: string;
  attemptId: string;
  attemptNumber: number;
  maxAttempts: number;
  statusCode?: number;
  responseExcerpt?: string;
  durationMs?: number;
  retryAfterMs?: number;
  failure?: DeliveryFailure;
}) {
  const succeeded = input.statusCode !== undefined && input.statusCode >= 200 && input.statusCode < 300;
  const retryable = input.failure ? isRetryableFailure(input.failure) : false;
  const shouldRetry = !succeeded && retryable && input.attemptNumber < input.maxAttempts;
  const targetStatus: DeliveryStatus = succeeded ? 'delivered' : shouldRetry ? 'retry_wait' : 'dead_letter';
  assertDeliveryTransition('delivering', targetStatus);
  const nextAttemptAt = shouldRetry
    ? calculateNextAttemptAt(input.attemptNumber, new Date(), {
        ...(input.retryAfterMs === undefined ? {} : { retryAfterMs: input.retryAfterMs })
      })
    : null;
  const errorCode = succeeded ? null : input.failure?.kind === 'http'
    ? `HTTP_${input.failure.statusCode}`
    : input.failure?.kind === 'permanent' ? input.failure.code
    : input.failure?.kind === 'timeout' ? 'REQUEST_TIMEOUT'
    : input.failure?.kind === 'network' ? 'NETWORK_ERROR'
    : 'DELIVERY_FAILED';

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const current = await client.query<{ status: DeliveryStatus; attempt_count: number }>(
      `SELECT status, attempt_count
       FROM deliveries
       WHERE workspace_id = $1 AND id = $2
       FOR UPDATE`,
      [input.workspaceId, input.deliveryId]
    );
    const delivery = current.rows[0];
    if (!delivery || delivery.status !== 'delivering' || delivery.attempt_count !== input.attemptNumber) {
      await client.query('COMMIT');
      return;
    }

    const attemptUpdate = await client.query(
      `UPDATE delivery_attempts
       SET finished_at = now(), http_status = $2, response_excerpt = $3,
           error_code = $4, duration_ms = $5
       WHERE workspace_id = $1 AND id = $6 AND finished_at IS NULL`,
      [input.workspaceId, input.statusCode ?? null, input.responseExcerpt?.slice(0, 2048) ?? null,
        errorCode, input.durationMs ?? null, input.attemptId]
    );
    if (attemptUpdate.rowCount !== 1) {
      throw new Error('The delivery attempt was already completed or replaced.');
    }

    if (succeeded) {
      await client.query(
        `UPDATE deliveries
         SET status = 'delivered', delivered_at = now(), lease_expires_at = NULL,
             last_http_status = $3, last_error_code = NULL, updated_at = now()
         WHERE workspace_id = $1 AND id = $2`,
        [input.workspaceId, input.deliveryId, input.statusCode]
      );
    } else if (shouldRetry && nextAttemptAt) {
      await client.query(
        `UPDATE deliveries
         SET status = 'retry_wait', next_attempt_at = $3, lease_expires_at = NULL,
             last_http_status = $4, last_error_code = $5, updated_at = now()
         WHERE workspace_id = $1 AND id = $2`,
        [input.workspaceId, input.deliveryId, nextAttemptAt, input.statusCode ?? null, errorCode]
      );
      await client.query(
        `UPDATE outbox_messages
         SET published_at = NULL, available_at = $3, locked_by = NULL, locked_until = NULL,
             last_error = $4
         WHERE workspace_id = $1 AND delivery_id = $2`,
        [input.workspaceId, input.deliveryId, nextAttemptAt, errorCode]
      );
    } else {
      await client.query(
        `UPDATE deliveries
         SET status = 'dead_letter', lease_expires_at = NULL,
             last_http_status = $3, last_error_code = $4, updated_at = now()
         WHERE workspace_id = $1 AND id = $2`,
        [input.workspaceId, input.deliveryId, input.statusCode ?? null, errorCode]
      );
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function processDelivery(job: DeliveryJob): Promise<void> {
  const delivery = await claimDelivery(job.workspaceId, job.deliveryId);
  if (!delivery) return;

  let result: {
    statusCode?: number;
    responseExcerpt?: string;
    durationMs?: number;
    failure?: DeliveryFailure;
  };

  try {
    const encrypted = {
      ciphertext: delivery.secretCiphertext,
      iv: delivery.secretIv,
      authTag: delivery.secretAuthTag
    };
    const secret = decryptEndpointSecret(encrypted, env.ENDPOINT_SECRET_ENCRYPTION_KEY);
    const { url, addresses } = await resolvePublicDestination(delivery.destinationUrl);
    const body = JSON.stringify({ id: delivery.eventId, type: delivery.eventType, data: delivery.payload });
    const response = await sendWebhook({
      url,
      addresses,
      body,
      secret,
      eventId: delivery.eventId,
      deliveryId: job.deliveryId,
      timeoutMs: delivery.timeoutMs
    });

    result = {
      statusCode: response.statusCode,
      responseExcerpt: response.responseExcerpt,
      durationMs: response.durationMs,
      ...(response.retryAfterMs === undefined ? {} : { retryAfterMs: response.retryAfterMs }),
      ...(response.statusCode >= 200 && response.statusCode < 300
        ? {}
        : { failure: { kind: 'http' as const, statusCode: response.statusCode } })
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Delivery failed';
    const permanent = /non-public network|not allowed|must use HTTPS|IP-literal|encryption key|unable to authenticate data|certificate|TLS/i.test(message);
    const timeout = /timed out/i.test(message);
    result = {
      failure: permanent
        ? { kind: 'permanent', code: 'DESTINATION_BLOCKED' }
        : timeout ? { kind: 'timeout' } : { kind: 'network' }
    };
  }

  await finishDelivery({
    ...job,
    attemptId: delivery.attemptId,
    attemptNumber: delivery.attemptNumber,
    maxAttempts: delivery.maxAttempts,
    ...result
  });
}

export function startDeliveryWorker() {
  return new Worker<DeliveryJob>(DELIVERY_QUEUE, async (job) => processDelivery(job.data), {
    connection: workerRedis,
    concurrency: 10,
    lockDuration: 60_000
  });
}
