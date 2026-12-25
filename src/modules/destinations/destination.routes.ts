import { Router } from 'express';
import { pool } from '../../db/pool.js';
import { env } from '../../config/env.js';
import { requireApiKey } from '../auth/api-key.middleware.js';
import { createDestinationSchema } from './destination.schemas.js';
import { encryptEndpointSecret } from './secret-vault.js';
import { resolvePublicDestination } from './url-policy.js';
import { AppError } from '../../shared.js';

export const destinationRouter = Router();

destinationRouter.post('/', requireApiKey('manage'), async (req, res) => {
  const input = createDestinationSchema.parse(req.body);
  let destinationUrl: URL;
  try {
    const resolved = await resolvePublicDestination(input.url);
    destinationUrl = resolved.url;
  } catch (error) {
    throw new AppError(400, error instanceof Error ? error.message : 'Destination URL is not allowed.', 'INVALID_DESTINATION_URL');
  }

  const encrypted = encryptEndpointSecret(input.secret, env.ENDPOINT_SECRET_ENCRYPTION_KEY);
  const result = await pool.query<{ id: string; name: string; url: string; event_types: string[]; timeout_ms: number; max_attempts: number; created_at: string }>(
    `INSERT INTO destinations (
       workspace_id, name, url, secret_ciphertext, secret_iv, secret_auth_tag,
       event_types, timeout_ms, max_attempts
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id, name, url, event_types, timeout_ms, max_attempts, created_at`,
    [
      req.apiKey!.workspaceId,
      input.name,
      destinationUrl.toString(),
      encrypted.ciphertext,
      encrypted.iv,
      encrypted.authTag,
      input.eventTypes,
      input.timeoutMs,
      input.maxAttempts
    ]
  );

  res.status(201).json({ destination: result.rows[0] });
});

destinationRouter.get('/', requireApiKey('read'), async (req, res) => {
  const result = await pool.query(
    `SELECT id, name, url, event_types, timeout_ms, max_attempts, is_enabled, created_at, updated_at
     FROM destinations
     WHERE workspace_id = $1
     ORDER BY created_at DESC`,
    [req.apiKey!.workspaceId]
  );
  res.json({ destinations: result.rows });
});
