import type { RequestHandler } from 'express';
import { pool } from '../../db/pool.js';
import { env } from '../../config/env.js';
import { AppError } from '../../shared.js';
import { getApiKeyPrefix, verifyApiKey } from './api-key.js';

export function requireApiKey(...requiredPermissions: string[]): RequestHandler {
  return async (req, _res, next) => {
    try {
      const authorization = req.header('authorization');
      const [scheme, value] = authorization?.split(' ') ?? [];
      if (scheme !== 'Bearer' || !value) {
        throw new AppError(401, 'A valid API key is required.', 'API_KEY_REQUIRED');
      }

      const prefix = getApiKeyPrefix(value);
      if (!prefix) throw new AppError(401, 'The API key is invalid.', 'INVALID_API_KEY');

      const result = await pool.query<{
        id: string;
        workspace_id: string;
        key_hash: Buffer;
        permissions: string[];
      }>(
        `SELECT id, workspace_id, key_hash, permissions
         FROM api_keys
         WHERE key_prefix = $1 AND revoked_at IS NULL`,
        [prefix]
      );
      const key = result.rows[0];
      if (!key || !verifyApiKey(value, key.key_hash, env.API_KEY_PEPPER)) {
        throw new AppError(401, 'The API key is invalid.', 'INVALID_API_KEY');
      }

      const permissions = new Set(key.permissions);
      if (!requiredPermissions.every((permission) => permissions.has(permission))) {
        throw new AppError(403, 'This API key does not have the required permission.', 'INSUFFICIENT_API_KEY_PERMISSIONS');
      }

      req.apiKey = { id: key.id, workspaceId: key.workspace_id, permissions: key.permissions };
      void pool.query('UPDATE api_keys SET last_used_at = now() WHERE id = $1', [key.id])
        .catch((error: unknown) => console.error('Failed to update API key usage time', error));
      next();
    } catch (error) {
      next(error);
    }
  };
}
