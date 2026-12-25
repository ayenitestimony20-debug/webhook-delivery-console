import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export interface GeneratedApiKey {
  value: string;
  prefix: string;
  hash: Buffer;
}

function hashKey(value: string, pepper: string): Buffer {
  return createHmac('sha256', pepper).update(value, 'utf8').digest();
}

export function generateApiKey(pepper: string): GeneratedApiKey {
  if (pepper.length < 32) throw new Error('API key pepper must contain at least 32 characters.');

  const prefix = randomBytes(8).toString('hex');
  const secret = randomBytes(32).toString('base64url');
  const value = `whd_live_${prefix}_${secret}`;

  return { value, prefix, hash: hashKey(value, pepper) };
}

export function getApiKeyPrefix(value: string): string | null {
  const match = /^whd_live_([a-f0-9]{16})_[A-Za-z0-9_-]{43}$/.exec(value);
  return match?.[1] ?? null;
}

export function verifyApiKey(value: string, expectedHash: Buffer, pepper: string): boolean {
  const prefix = getApiKeyPrefix(value);
  if (!prefix || expectedHash.length !== 32 || pepper.length < 32) return false;
  const actualHash = hashKey(value, pepper);
  return timingSafeEqual(actualHash, expectedHash);
}
