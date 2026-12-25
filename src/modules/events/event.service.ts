import { createHash } from 'node:crypto';
import { pool } from '../../db/pool.js';
import { AppError } from '../../shared.js';
import type { CreateEventInput } from './event.schemas.js';
import { encodeEventCursor } from './event.cursor.js';

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`;
}

function hashPayload(event: CreateEventInput): string {
  return createHash('sha256').update(stableStringify(event), 'utf8').digest('hex');
}

export interface IngestedEvent {
  eventId: string;
  eventType: string;
  deliveriesCreated: number;
  replayed: boolean;
}

export async function ingestEvent(
  workspaceId: string,
  idempotencyKey: string,
  input: CreateEventInput
): Promise<IngestedEvent> {
  const client = await pool.connect();
  const payloadHash = hashPayload(input);

  try {
    await client.query('BEGIN');
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO events (workspace_id, event_type, payload, payload_hash, idempotency_key)
       VALUES ($1, $2, $3::jsonb, $4, $5)
       ON CONFLICT (workspace_id, idempotency_key) DO NOTHING
       RETURNING id`,
      [workspaceId, input.type, JSON.stringify(input.data), payloadHash, idempotencyKey]
    );

    if (inserted.rowCount === 0) {
      const existing = await client.query<{
        id: string;
        event_type: string;
        payload_hash: string;
      }>(
        `SELECT id, event_type, payload_hash
         FROM events
         WHERE workspace_id = $1 AND idempotency_key = $2`,
        [workspaceId, idempotencyKey]
      );
      const prior = existing.rows[0];
      if (!prior || prior.payload_hash.trim() !== payloadHash) {
        throw new AppError(409, 'This idempotency key was already used for a different event.', 'IDEMPOTENCY_KEY_REUSED');
      }

      const count = await client.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM deliveries WHERE workspace_id = $1 AND event_id = $2',
        [workspaceId, prior.id]
      );
      await client.query('COMMIT');
      return {
        eventId: prior.id,
        eventType: prior.event_type,
        deliveriesCreated: Number(count.rows[0]!.count),
        replayed: true
      };
    }

    const eventId = inserted.rows[0]!.id;
    const deliveries = await client.query<{ id: string }>(
      `INSERT INTO deliveries (workspace_id, event_id, destination_id, max_attempts)
       SELECT $1, $2, id, max_attempts
       FROM destinations
       WHERE workspace_id = $1
         AND is_enabled = true
         AND event_types @> ARRAY[$3]::text[]
       RETURNING id`,
      [workspaceId, eventId, input.type]
    );

    if (deliveries.rows.length > 0) {
      await client.query(
        `INSERT INTO outbox_messages (workspace_id, delivery_id)
         SELECT $1, ids.delivery_id
         FROM unnest($2::uuid[]) AS ids(delivery_id)`,
        [workspaceId, deliveries.rows.map((delivery) => delivery.id)]
      );
    }

    await client.query('COMMIT');
    return {
      eventId,
      eventType: input.type,
      deliveriesCreated: deliveries.rows.length,
      replayed: false
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}


export interface EventListCursor {
  createdAt: Date;
  id: string;
}

export async function listEvents(workspaceId: string, limit: number, cursor?: EventListCursor) {
  const result = await pool.query<{
    id: string;
    type: string;
    created_at: Date;
    deliveries_total: number;
    delivered_count: number;
    active_count: number;
    failed_count: number;
  }>(
    `SELECT e.id, e.event_type AS type, e.created_at,
            count(d.id)::int AS deliveries_total,
            count(d.id) FILTER (WHERE d.status = 'delivered')::int AS delivered_count,
            count(d.id) FILTER (WHERE d.status IN ('queued', 'delivering', 'retry_wait'))::int AS active_count,
            count(d.id) FILTER (WHERE d.status = 'dead_letter')::int AS failed_count
     FROM events e
     LEFT JOIN deliveries d ON d.workspace_id = e.workspace_id AND d.event_id = e.id
     WHERE e.workspace_id = $1
       AND ($2::timestamptz IS NULL OR (e.created_at, e.id) < ($2::timestamptz, $3::uuid))
     GROUP BY e.id
     ORDER BY e.created_at DESC, e.id DESC
     LIMIT $4`,
    [workspaceId, cursor?.createdAt ?? null, cursor?.id ?? null, limit + 1]
  );

  const hasMore = result.rows.length > limit;
  const rows = result.rows.slice(0, limit);
  const last = rows.at(-1);
  return {
    events: rows.map((event) => ({
      id: event.id,
      type: event.type,
      createdAt: event.created_at.toISOString(),
      deliveries: {
        total: event.deliveries_total,
        delivered: event.delivered_count,
        active: event.active_count,
        failed: event.failed_count
      }
    })),
    nextCursor: hasMore && last
      ? encodeEventCursor({ createdAt: last.created_at, id: last.id })
      : null
  };
}


export async function getEventSummary(workspaceId: string, eventId: string) {
  const result = await pool.query(
    `SELECT
       e.id,
       e.event_type AS type,
       e.payload,
       e.created_at,
       COALESCE(
         jsonb_agg(
           jsonb_build_object(
             'id', d.id,
             'destinationId', d.destination_id,
             'status', d.status,
             'attemptCount', d.attempt_count,
             'maxAttempts', d.max_attempts,
             'lastHttpStatus', d.last_http_status,
             'lastErrorCode', d.last_error_code,
             'nextAttemptAt', d.next_attempt_at,
             'deliveredAt', d.delivered_at
           ) ORDER BY d.created_at, d.id
         ) FILTER (WHERE d.id IS NOT NULL),
         '[]'::jsonb
       ) AS deliveries
     FROM events e
     LEFT JOIN deliveries d ON d.workspace_id = e.workspace_id AND d.event_id = e.id
     WHERE e.workspace_id = $1 AND e.id = $2
     GROUP BY e.id`,
    [workspaceId, eventId]
  );
  return result.rows[0] ?? null;
}
