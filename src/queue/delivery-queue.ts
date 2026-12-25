import { Queue } from 'bullmq';
import { producerRedis } from './redis.js';

export interface DeliveryJob {
  workspaceId: string;
  deliveryId: string;
}

export const DELIVERY_QUEUE = 'webhook-deliveries';

export const deliveryQueue = new Queue<DeliveryJob>(DELIVERY_QUEUE, {
  connection: producerRedis,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 3000 },
    removeOnComplete: true,
    removeOnFail: { age: 7 * 24 * 60 * 60 }
  }
});
