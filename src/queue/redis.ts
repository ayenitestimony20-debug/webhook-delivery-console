import IORedis from 'ioredis';
import { env } from '../config/env.js';

function createConnection(maxRetriesPerRequest: number | null) {
  const connection = new IORedis(env.REDIS_URL, {
    maxRetriesPerRequest,
    enableReadyCheck: true
  });
  connection.on('error', (error) => {
    console.error('Redis connection error', error);
  });
  return connection;
}

export const healthRedis = createConnection(1);
export const producerRedis = createConnection(1);
export const workerRedis = createConnection(null);
