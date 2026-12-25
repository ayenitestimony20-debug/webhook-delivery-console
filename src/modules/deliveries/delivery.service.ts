import { pool } from '../../db/pool.js';

export async function getDeliveryAttempts(workspaceId: string, deliveryId: string) {
  const result = await pool.query<{
    delivery_id: string;
    attempt_id: string | null;
    attempt_number: number | null;
    started_at: Date | null;
    finished_at: Date | null;
    http_status: number | null;
    response_excerpt: string | null;
    error_code: string | null;
    duration_ms: number | null;
  }>(
    `SELECT d.id AS delivery_id, a.id AS attempt_id, a.attempt_number,
            a.started_at, a.finished_at, a.http_status, a.response_excerpt,
            a.error_code, a.duration_ms
     FROM deliveries d
     LEFT JOIN delivery_attempts a
       ON a.workspace_id = d.workspace_id AND a.delivery_id = d.id
     WHERE d.workspace_id = $1 AND d.id = $2
     ORDER BY a.attempt_number DESC NULLS LAST`,
    [workspaceId, deliveryId]
  );

  if (result.rows.length === 0) return null;
  return {
    deliveryId,
    attempts: result.rows.flatMap((row) => row.attempt_id ? [{
      id: row.attempt_id,
      attemptNumber: row.attempt_number,
      startedAt: row.started_at?.toISOString() ?? null,
      finishedAt: row.finished_at?.toISOString() ?? null,
      httpStatus: row.http_status,
      responseExcerpt: row.response_excerpt,
      errorCode: row.error_code,
      durationMs: row.duration_ms
    }] : [])
  };
}

