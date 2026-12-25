import test from 'node:test';
import assert from 'node:assert/strict';
import { generateApiKey, getApiKeyPrefix, verifyApiKey } from '../src/modules/auth/api-key.ts';

const pepper = 'test-pepper-that-is-long-enough-to-be-valid-32';

test('API keys contain a random lookup prefix and a high-entropy secret', () => {
  const first = generateApiKey(pepper);
  const second = generateApiKey(pepper);

  assert.match(first.value, /^whd_live_[a-f0-9]{16}_[A-Za-z0-9_-]{43}$/);
  assert.notEqual(first.value, second.value);
  assert.notEqual(first.prefix, second.prefix);
  assert.equal(getApiKeyPrefix(first.value), first.prefix);
});

test('API keys verify only against their original hash and pepper', () => {
  const key = generateApiKey(pepper);

  assert.equal(verifyApiKey(key.value, key.hash, pepper), true);
  assert.equal(verifyApiKey(`${key.value}x`, key.hash, pepper), false);
  assert.equal(verifyApiKey(key.value, key.hash, `${pepper}-different`), false);
  assert.equal(verifyApiKey(key.value, Buffer.alloc(31), pepper), false);
});

test('API key generation rejects a weak pepper', () => {
  assert.throws(() => generateApiKey('too-short'));
});
