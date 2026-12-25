export type DeliveryStatus =
  | 'queued'
  | 'delivering'
  | 'retry_wait'
  | 'delivered'
  | 'dead_letter'
  | 'paused'
  | 'cancelled';

const transitions: Record<DeliveryStatus, ReadonlySet<DeliveryStatus>> = {
  queued: new Set(['delivering', 'paused', 'cancelled']),
  delivering: new Set(['delivered', 'retry_wait', 'dead_letter', 'paused']),
  retry_wait: new Set(['delivering', 'paused', 'cancelled']),
  delivered: new Set(),
  dead_letter: new Set(['queued']),
  paused: new Set(['queued', 'cancelled']),
  cancelled: new Set()
};

export class InvalidDeliveryTransitionError extends Error {
  readonly from: DeliveryStatus;
  readonly to: DeliveryStatus;

  constructor(from: DeliveryStatus, to: DeliveryStatus) {
    super(`Delivery cannot move from ${from} to ${to}.`);
    this.name = 'InvalidDeliveryTransitionError';
    this.from = from;
    this.to = to;
  }
}

export function canTransitionDelivery(from: DeliveryStatus, to: DeliveryStatus): boolean {
  return transitions[from].has(to);
}

export function assertDeliveryTransition(from: DeliveryStatus, to: DeliveryStatus): void {
  if (!canTransitionDelivery(from, to)) {
    throw new InvalidDeliveryTransitionError(from, to);
  }
}

export function isTerminalDeliveryStatus(status: DeliveryStatus): boolean {
  return status === 'delivered' || status === 'cancelled';
}
