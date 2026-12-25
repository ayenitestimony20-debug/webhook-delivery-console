import { Redis } from 'ioredis';
import { env } from '../config/env.js';

function createConnection(maxRetriesPerRequest: number | null): Redis {
  const connection = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest,
    enableReadyCheck: true
  });

  connection.on('error', (error: Error) => {
    console.error('Redis connection error', error.message);
  });

  return connection;
}

export const healthRedis = createConnection(1);
export const producerRedis = createConnection(1);
export const workerRedis = createConnection(null);
