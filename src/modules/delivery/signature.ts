import { createHmac, timingSafeEqual } from 'node:crypto';

export interface SignatureVerificationOptions {
  nowSeconds?: number;
  toleranceSeconds?: number;
}

export function createWebhookSignature(secret: string, timestamp: number, rawBody: string): string {
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
    throw new RangeError('Timestamp must be a non-negative integer.');
  }
  const digest = createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');
  return `t=${timestamp},v1=${digest}`;
}

export function verifyWebhookSignature(
  secret: string,
  signatureHeader: string,
  rawBody: string,
  options: SignatureVerificationOptions = {}
): boolean {
  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1_000);
  const toleranceSeconds = options.toleranceSeconds ?? 300;
  if (!Number.isSafeInteger(nowSeconds) || !Number.isSafeInteger(toleranceSeconds) || toleranceSeconds < 0) {
    return false;
  }

  const match = /^t=(\d{1,12}),v1=([a-f0-9]{64})$/.exec(signatureHeader);
  if (!match) return false;

  const timestamp = Number(match[1]);
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowSeconds - timestamp) > toleranceSeconds) {
    return false;
  }

  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest();
  const received = Buffer.from(match[2]!, 'hex');
  return expected.length === received.length && timingSafeEqual(expected, received);
}
