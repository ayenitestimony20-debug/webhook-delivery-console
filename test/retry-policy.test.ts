import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateNextAttemptAt,
  calculateRetryDelay,
  parseRetryAfter,
  isRetryableFailure
} from '../src/modules/delivery/retry-policy.ts';

test('transient HTTP responses are retried', () => {
  for (const statusCode of [408, 425, 429, 500, 502, 503, 504]) {
    assert.equal(isRetryableFailure({ kind: 'http', statusCode }), true);
  }
});

test('permanent HTTP responses are not retried', () => {
  for (const statusCode of [400, 401, 403, 404, 409, 410, 422]) {
    assert.equal(isRetryableFailure({ kind: 'http', statusCode }), false);
  }
});

test('security and configuration failures are not retried', () => {
  assert.equal(isRetryableFailure({ kind: 'permanent', code: 'DESTINATION_BLOCKED' }), false);
});

test('network errors and timeouts are retried', () => {
  assert.equal(isRetryableFailure({ kind: 'network' }), true);
  assert.equal(isRetryableFailure({ kind: 'timeout' }), true);
});

test('retry delay grows exponentially with bounded jitter', () => {
  assert.equal(calculateRetryDelay(1, { baseDelayMs: 1_000, random: () => 0 }), 500);
  assert.equal(calculateRetryDelay(1, { baseDelayMs: 1_000, random: () => 1 }), 1_000);
  assert.equal(calculateRetryDelay(3, { baseDelayMs: 1_000, random: () => 1 }), 4_000);
  assert.equal(calculateRetryDelay(10, { baseDelayMs: 1_000, maxDelayMs: 5_000, random: () => 1 }), 5_000);
});

test('invalid retry inputs are rejected', () => {
  assert.throws(() => calculateRetryDelay(0));
  assert.throws(() => calculateRetryDelay(1.5));
  assert.throws(() => calculateRetryDelay(1, { random: () => 1.1 }));
});

test('next attempt time is derived from the supplied clock', () => {
  const now = new Date('2026-12-25T08:00:00.000Z');
  const result = calculateNextAttemptAt(2, now, {
    baseDelayMs: 1_000,
    random: () => 1
  });
  assert.equal(result.toISOString(), '2026-12-25T08:00:02.000Z');
});


test('Retry-After accepts seconds and HTTP dates while enforcing the configured cap', () => {
  const now = new Date('2026-12-25T08:00:00.000Z');
  assert.equal(parseRetryAfter('15', now), 15_000);
  assert.equal(parseRetryAfter('Fri, 25 Dec 2026 08:00:05 GMT', now), 5_000);
  assert.equal(parseRetryAfter('Fri, 25 Dec 2026 07:59:00 GMT', now), 0);
  assert.equal(parseRetryAfter('3600', now), 15 * 60 * 1_000);
  assert.equal(parseRetryAfter('not-a-date', now), null);
});

test('Retry-After overrides exponential backoff when supplied', () => {
  const now = new Date('2026-12-25T08:00:00.000Z');
  const result = calculateNextAttemptAt(4, now, { retryAfterMs: 20_000 });
  assert.equal(result.toISOString(), '2026-12-25T08:00:20.000Z');
});
