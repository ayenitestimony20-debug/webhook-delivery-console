import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPublicAddress,
  parseDestinationUrl,
  resolvePublicDestination
} from '../src/modules/destinations/url-policy.ts';

test('only absolute HTTPS URLs are accepted for external destinations', () => {
  assert.equal(parseDestinationUrl('https://hooks.example.com/events').hostname, 'hooks.example.com');
  assert.throws(() => parseDestinationUrl('/relative/path'));
  assert.throws(() => parseDestinationUrl('http://hooks.example.com/events'));
});

test('credentials, fragments, IP literals and non-standard ports are rejected', () => {
  assert.throws(() => parseDestinationUrl('https://user:pass@example.com/hook'));
  assert.throws(() => parseDestinationUrl('https://example.com/hook#fragment'));
  assert.throws(() => parseDestinationUrl('https://127.0.0.1/hook'));
  assert.throws(() => parseDestinationUrl('https://example.com:8443/hook'));
});

test('private, loopback, link-local, documentation and reserved IPv4 ranges are blocked', () => {
  for (const address of [
    '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.1.1', '172.20.1.1',
    '192.168.1.10', '192.0.2.10', '198.51.100.5', '203.0.113.8', '224.0.0.1', '240.0.0.1'
  ]) {
    assert.equal(isPublicAddress(address), false, address);
  }
});

test('public IPv4 and global IPv6 addresses pass the address classifier', () => {
  assert.equal(isPublicAddress('8.8.8.8'), true);
  assert.equal(isPublicAddress('1.1.1.1'), true);
  assert.equal(isPublicAddress('2606:4700:4700::1111'), true);
});

test('private IPv6, mapped IPv4 and documentation ranges are blocked', () => {
  assert.equal(isPublicAddress('::1'), false);
  assert.equal(isPublicAddress('fc00::1'), false);
  assert.equal(isPublicAddress('fe80::1'), false);
  assert.equal(isPublicAddress('::ffff:127.0.0.1'), false);
  assert.equal(isPublicAddress('2001:db8::1'), false);
  assert.equal(isPublicAddress('2002:c000:0201::1'), false);
  assert.equal(isPublicAddress('3fff::1'), false);
});

test('development can opt into local HTTP receivers without allowing it in production mode', () => {
  assert.equal(parseDestinationUrl('http://localhost:9000/callback', true).hostname, 'localhost');
  assert.throws(() => parseDestinationUrl('http://localhost:9000/callback'));
  assert.throws(() => parseDestinationUrl('http://127.0.0.1/callback', true));
});

test('DNS resolution rejects mixed public and private address sets', async () => {
  const mixedResolver = async () => [
    { address: '8.8.8.8', family: 4 },
    { address: '10.0.0.8', family: 4 }
  ];
  await assert.rejects(
    resolvePublicDestination('https://hooks.example.com', mixedResolver),
    /non-public network address/
  );
});
