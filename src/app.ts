import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { env } from './config/env.js';
import { destinationRouter } from './modules/destinations/destination.routes.js';
import { eventRouter } from './modules/events/event.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { identityRouter } from './modules/auth/identity.routes.js';
import { deliveryRouter } from './modules/deliveries/delivery.routes.js';
import { fileURLToPath } from 'node:url';
import { errorHandler, notFoundHandler } from './middleware/errors.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: env.CLIENT_ORIGIN, methods: ['GET', 'POST'], allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'] }));
  app.use(express.json({ limit: '256kb', strict: true }));
  app.use(rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false }));

  app.use('/health', healthRouter);
  app.use('/v1/keys', identityRouter);
  app.use('/v1/events', eventRouter);
  app.use('/v1/destinations', destinationRouter);
  app.use('/v1/deliveries', deliveryRouter);
  app.use(express.static(fileURLToPath(new URL('../public/', import.meta.url))));
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
