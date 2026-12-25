import { Router } from 'express';
import { pool } from '../../db/pool.js';
import { requireApiKey } from './api-key.middleware.js';

export const identityRouter = Router();

identityRouter.get('/me', requireApiKey(), async (req, res) => {
  const result = await pool.query<{ workspace_name: string; workspace_slug: string; key_label: string; key_prefix: string }>(
    `SELECT w.name AS workspace_name, w.slug AS workspace_slug,
            k.label AS key_label, k.key_prefix
     FROM api_keys k
     JOIN workspaces w ON w.id = k.workspace_id
     WHERE k.id = $1 AND k.workspace_id = $2`,
    [req.apiKey!.id, req.apiKey!.workspaceId]
  );
  const identity = result.rows[0];
  if (!identity) {
    res.status(401).json({ error: { code: 'API_KEY_REVOKED', message: 'The API key is no longer available.' } });
    return;
  }

  res.json({
    workspace: { name: identity.workspace_name, slug: identity.workspace_slug },
    apiKey: { label: identity.key_label, prefix: identity.key_prefix },
    permissions: req.apiKey!.permissions
  });
});
