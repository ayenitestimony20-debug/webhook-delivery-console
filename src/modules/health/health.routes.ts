import { Router } from 'express';
import { pool } from '../../db/pool.js';
import { healthRedis } from '../../queue/redis.js';

export const healthRouter = Router();

healthRouter.get('/', async (_req, res) => {
  const checks = await Promise.allSettled([
    pool.query('SELECT 1'),
    healthRedis.ping()
  ]);
  const database = checks[0]?.status === 'fulfilled';
  const queue = checks[1]?.status === 'fulfilled' && checks[1].value === 'PONG';
  const healthy = database && queue;

  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    services: { database: database ? 'ok' : 'unavailable', queue: queue ? 'ok' : 'unavailable' }
  });
});
