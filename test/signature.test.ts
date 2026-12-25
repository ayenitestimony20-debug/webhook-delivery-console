import test from 'node:test';
import assert from 'node:assert/strict';
import { createWebhookSignature, verifyWebhookSignature } from '../src/modules/delivery/signature.ts';

const secret = 'test-only-signing-secret';
const body = '{"id":"evt_123","type":"invoice.paid","data":{"amount":1250}}';
const timestamp = 1_798_193_600;

test('a signature verifies for the exact raw request body', () => {
  const signature = createWebhookSignature(secret, timestamp, body);
  assert.equal(verifyWebhookSignature(secret, signature, body, { nowSeconds: timestamp }), true);
});

test('changing the body invalidates the signature', () => {
  const signature = createWebhookSignature(secret, timestamp, body);
  assert.equal(verifyWebhookSignature(secret, signature, `${body} `, { nowSeconds: timestamp }), false);
});

test('an old timestamp is rejected to limit replay attacks', () => {
  const signature = createWebhookSignature(secret, timestamp, body);
  assert.equal(verifyWebhookSignature(secret, signature, body, { nowSeconds: timestamp + 301 }), false);
});

test('malformed and wrong-secret signatures are rejected', () => {
  const signature = createWebhookSignature(secret, timestamp, body);
  assert.equal(verifyWebhookSignature('wrong-secret', signature, body, { nowSeconds: timestamp }), false);
  assert.equal(verifyWebhookSignature(secret, 'v1=not-a-signature', body, { nowSeconds: timestamp }), false);
});
