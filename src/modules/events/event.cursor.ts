import { AppError } from '../../shared.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/;

export interface EventCursor {
  createdAt: Date;
  id: string;
}

export function encodeEventCursor(cursor: EventCursor): string {
  return Buffer.from(JSON.stringify({
    createdAt: cursor.createdAt.toISOString(),
    id: cursor.id
  })).toString('base64url');
}

export function decodeEventCursor(value: string): EventCursor {
  try {
    const decoded: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) throw new Error('Invalid cursor');

    const candidate = decoded as Record<string, unknown>;
    const createdAtValue = candidate['createdAt'];
    const idValue = candidate['id'];

    if (typeof createdAtValue !== 'string') throw new Error('Invalid cursor timestamp');
    const timestampParts = ISO_TIMESTAMP_PATTERN.exec(createdAtValue);
    if (!timestampParts) throw new Error('Invalid cursor timestamp');
    if (typeof idValue !== 'string' || !UUID_PATTERN.test(idValue)) {
      throw new Error('Invalid cursor identifier');
    }

    const createdAt = new Date(createdAtValue);
    const [year, month, day, hour, minute, second] = timestampParts.slice(1, 7).map(Number);
    if (!Number.isFinite(createdAt.getTime()) ||
      createdAt.getUTCFullYear() !== year || createdAt.getUTCMonth() + 1 !== month ||
      createdAt.getUTCDate() !== day || createdAt.getUTCHours() !== hour ||
      createdAt.getUTCMinutes() !== minute || createdAt.getUTCSeconds() !== second) {
      throw new Error('Invalid cursor date');
    }

    return { createdAt, id: idValue };
  } catch {
    throw new AppError(400, 'The event cursor is invalid.', 'INVALID_EVENT_CURSOR');
  }
}
