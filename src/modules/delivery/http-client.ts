import { request as httpsRequest } from 'node:https';
import type { ResolvedAddress } from '../destinations/url-policy.js';
import { createWebhookSignature } from './signature.js';
import { parseRetryAfter } from './retry-policy.js';

export interface WebhookResponse {
  statusCode: number;
  responseExcerpt: string;
  durationMs: number;
  retryAfterMs?: number;
}

export function sendWebhook(input: {
  url: URL;
  addresses: ResolvedAddress[];
  body: string;
  secret: string;
  eventId: string;
  deliveryId: string;
  timeoutMs: number;
}): Promise<WebhookResponse> {
  const address = input.addresses.find((item) => item.family === 4) ?? input.addresses[0];
  if (!address) throw new Error('Destination did not resolve to a public address.');

  const timestamp = Math.floor(Date.now() / 1_000);
  const signature = createWebhookSignature(input.secret, timestamp, input.body);
  const startedAt = Date.now();

  return new Promise((resolve, reject) => {
    let responseExcerpt = '';
    const request = httpsRequest(input.url, {
      method: 'POST',
      lookup: (_hostname, options, callback) => {
        if (options.all) {
          callback(null, [{ address: address.address, family: address.family }]);
          return;
        }
        callback(null, address.address, address.family);
      },
      servername: input.url.hostname,
      timeout: input.timeoutMs,
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(input.body),
        'user-agent': 'Webhook-Delivery-Console/0.1',
        'x-event-id': input.eventId,
        'x-delivery-id': input.deliveryId,
        'x-webhook-timestamp': String(timestamp),
        'x-webhook-signature': signature
      }
    }, (response) => {
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => {
        if (responseExcerpt.length < 2048) {
          responseExcerpt += chunk.slice(0, 2048 - responseExcerpt.length);
        }
      });
      response.on('end', () => {
        const retryAfter = response.headers['retry-after'];
        const retryAfterMs = parseRetryAfter(typeof retryAfter === 'string' ? retryAfter : undefined);
        const result: WebhookResponse = {
          statusCode: response.statusCode ?? 0,
          responseExcerpt,
          durationMs: Date.now() - startedAt
        };
        if (retryAfterMs !== null) result.retryAfterMs = retryAfterMs;
        resolve(result);
      });
    });

    request.on('timeout', () => request.destroy(new Error('Destination request timed out.')));
    request.on('error', reject);
    request.end(input.body);
  });
}

