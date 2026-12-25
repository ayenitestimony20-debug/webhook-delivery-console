import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { decryptEndpointSecret, encryptEndpointSecret } from '../src/modules/destinations/secret-vault.ts';

const key = randomBytes(32).toString('base64');

test('endpoint signing secrets round-trip through authenticated encryption', () => {
  const encrypted = encryptEndpointSecret('whsec_test_secret', key);
  assert.notEqual(encrypted.ciphertext.toString('utf8'), 'whsec_test_secret');
  assert.equal(decryptEndpointSecret(encrypted, key), 'whsec_test_secret');
});

test('modified ciphertext fails authentication', () => {
  const encrypted = encryptEndpointSecret('whsec_test_secret', key);
  const tampered = { ...encrypted, ciphertext: Buffer.from(encrypted.ciphertext) };
  tampered.ciphertext[0] = tampered.ciphertext[0]! ^ 1;
  assert.throws(() => decryptEndpointSecret(tampered, key));
});

test('encryption keys must decode to exactly 32 bytes', () => {
  assert.throws(() => encryptEndpointSecret('secret', 'not-a-key'));
});
