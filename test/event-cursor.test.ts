import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeEventCursor, encodeEventCursor } from '../src/modules/events/event.cursor.ts';

const cursor = {
  createdAt: new Date('2026-12-25T08:00:00.000Z'),
  id: '123e4567-e89b-42d3-a456-426614174000'
};

function encoded(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

test('event cursors round-trip with stable timestamps and identifiers', () => {
  assert.deepEqual(decodeEventCursor(encodeEventCursor(cursor)), cursor);
});

test('malformed and incomplete event cursors are rejected', () => {
  assert.throws(() => decodeEventCursor('not-a-cursor'), /cursor is invalid/i);
  assert.throws(() => decodeEventCursor(encoded({ id: 'not-a-uuid' })), /cursor is invalid/i);
  assert.throws(() => decodeEventCursor(encoded({ createdAt: '2026-13-40T30:00:00Z', id: cursor.id })), /cursor is invalid/i);
  assert.throws(() => decodeEventCursor(encoded({ createdAt: '2026-02-30T08:00:00Z', id: cursor.id })), /cursor is invalid/i);
  assert.throws(() => decodeEventCursor(encoded([])), /cursor is invalid/i);
});
