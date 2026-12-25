import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertDeliveryTransition,
  canTransitionDelivery,
  InvalidDeliveryTransitionError,
  isTerminalDeliveryStatus
} from '../src/modules/delivery/state-machine.ts';

test('queued deliveries can start or be paused', () => {
  assert.equal(canTransitionDelivery('queued', 'delivering'), true);
  assert.equal(canTransitionDelivery('queued', 'paused'), true);
  assert.equal(canTransitionDelivery('queued', 'delivered'), false);
});

test('a delivery can retry and later succeed', () => {
  assertDeliveryTransition('delivering', 'retry_wait');
  assertDeliveryTransition('retry_wait', 'delivering');
  assertDeliveryTransition('delivering', 'delivered');
});

test('terminal deliveries cannot be reopened accidentally', () => {
  assert.equal(isTerminalDeliveryStatus('delivered'), true);
  assert.equal(isTerminalDeliveryStatus('cancelled'), true);
  assert.equal(canTransitionDelivery('delivered', 'queued'), false);
  assert.equal(canTransitionDelivery('cancelled', 'delivering'), false);
});

test('dead-letter deliveries can only be replayed through an explicit transition', () => {
  assert.equal(canTransitionDelivery('dead_letter', 'queued'), true);
  assert.throws(
    () => assertDeliveryTransition('dead_letter', 'delivering'),
    InvalidDeliveryTransitionError
  );
});
