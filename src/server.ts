import { createServer } from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { migrate } from './db/migrations.js';
import { pool } from './db/pool.js';
import { healthRedis, producerRedis, workerRedis } from './queue/redis.js';
import { startOutboxDispatcher } from './workers/outbox-dispatcher.js';
import { startDeliveryWorker } from './workers/delivery-worker.js';

async function waitForRedis(connection: typeof healthRedis): Promise<void> {
  if (connection.status === 'ready') return;
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error('Redis did not become ready within 15 seconds.'));
    }, 15_000);
    const onReady = () => { cleanup(); resolve(); };
    const onEnd = () => { cleanup(); reject(new Error('Redis connection closed before becoming ready.')); };
    const cleanup = () => {
      clearTimeout(timeout);
      connection.off('ready', onReady);
      connection.off('end', onEnd);
    };
    connection.once('ready', onReady);
    connection.once('end', onEnd);
    if (connection.status === 'ready') onReady();
    else if (connection.status === 'end') onEnd();
  });
}

async function main() {
  await migrate();
  await Promise.all([waitForRedis(healthRedis), waitForRedis(producerRedis), waitForRedis(workerRedis)]);

  const server = createServer(createApp());
  const dispatcher = startOutboxDispatcher();
  const worker = startDeliveryWorker();

  server.listen(env.PORT, () => {
    console.log(`Webhook delivery API listening on port ${env.PORT}`);
  });

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    console.log(`Received ${signal}; shutting down.`);
    const serverClosed = new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    await Promise.allSettled([serverClosed, dispatcher.stop(), worker.close()]);
    await Promise.allSettled([pool.end(), healthRedis.quit(), producerRedis.quit(), workerRedis.quit()]);
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch(async (error: unknown) => {
  console.error('Application startup failed', error);
  await Promise.allSettled([pool.end()]);
  healthRedis.disconnect();
  producerRedis.disconnect();
  workerRedis.disconnect();
  process.exitCode = 1;
});
