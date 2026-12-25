export type DeliveryFailure =
  | { kind: 'http'; statusCode: number }
  | { kind: 'network' }
  | { kind: 'timeout' }
  | { kind: 'permanent'; code: string };

const RETRYABLE_STATUS_CODES = new Set([408, 425, 429, 500, 502, 503, 504]);

export function isRetryableFailure(failure: DeliveryFailure): boolean {
  if (failure.kind === 'network' || failure.kind === 'timeout') return true;
  if (failure.kind === 'permanent') return false;
  return RETRYABLE_STATUS_CODES.has(failure.statusCode);
}

export function calculateRetryDelay(
  attemptNumber: number,
  options: { baseDelayMs?: number; maxDelayMs?: number; random?: () => number } = {}
): number {
  const baseDelayMs = options.baseDelayMs ?? 1_000;
  const maxDelayMs = options.maxDelayMs ?? 15 * 60 * 1_000;
  const random = options.random ?? Math.random;

  if (!Number.isSafeInteger(attemptNumber) || attemptNumber < 1) {
    throw new RangeError('Attempt number must be a positive integer.');
  }
  if (!Number.isSafeInteger(baseDelayMs) || baseDelayMs < 1) {
    throw new RangeError('Base delay must be a positive integer.');
  }
  if (!Number.isSafeInteger(maxDelayMs) || maxDelayMs < baseDelayMs) {
    throw new RangeError('Maximum delay must be an integer at least as large as the base delay.');
  }

  const exponential = Math.min(maxDelayMs, baseDelayMs * (2 ** (attemptNumber - 1)));
  const randomValue = random();
  if (!Number.isFinite(randomValue) || randomValue < 0 || randomValue > 1) {
    throw new RangeError('Random source must return a value between 0 and 1.');
  }

  return Math.floor(exponential * (0.5 + randomValue * 0.5));
}


export function parseRetryAfter(
  value: string | undefined,
  now: Date = new Date(),
  maxDelayMs = 15 * 60 * 1_000
): number | null {
  if (!value || !Number.isSafeInteger(maxDelayMs) || maxDelayMs < 0 || Number.isNaN(now.getTime())) return null;

  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds)) return null;
    return seconds >= maxDelayMs / 1_000 ? maxDelayMs : seconds * 1_000;
  }

  const retryAt = Date.parse(trimmed);
  if (!Number.isFinite(retryAt)) return null;
  return Math.min(maxDelayMs, Math.max(0, retryAt - now.getTime()));
}

export function calculateNextAttemptAt(
  attemptNumber: number,
  now: Date,
  options: { baseDelayMs?: number; maxDelayMs?: number; random?: () => number; retryAfterMs?: number } = {}
): Date {
  if (Number.isNaN(now.getTime())) throw new RangeError('Current time is invalid.');
  if (!Number.isSafeInteger(attemptNumber) || attemptNumber < 1) {
    throw new RangeError('Attempt number must be a positive integer.');
  }
  let delay: number;
  if (options.retryAfterMs === undefined) {
    delay = calculateRetryDelay(attemptNumber, options);
  } else {
    const maxDelayMs = options.maxDelayMs ?? 15 * 60 * 1_000;
    if (!Number.isSafeInteger(maxDelayMs) || maxDelayMs < 0) {
      throw new RangeError('Maximum delay must be a non-negative integer.');
    }
    if (!Number.isSafeInteger(options.retryAfterMs) || options.retryAfterMs < 0) {
      throw new RangeError('Retry-After delay must be a non-negative integer.');
    }
    delay = Math.min(maxDelayMs, options.retryAfterMs);
  }
  return new Date(now.getTime() + delay);
}
