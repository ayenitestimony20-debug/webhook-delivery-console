import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../shared.js';
import { requireApiKey } from '../auth/api-key.middleware.js';
import { decodeEventCursor } from './event.cursor.js';
import { createEventSchema } from './event.schemas.js';
import { getEventSummary, ingestEvent, listEvents } from './event.service.js';

export const eventRouter = Router();

const eventListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(512).optional()
});

eventRouter.get('/', requireApiKey('read'), async (req, res) => {
  const query = eventListQuerySchema.parse(req.query);
  const cursor = query.cursor ? decodeEventCursor(query.cursor) : undefined;
  res.json(await listEvents(req.apiKey!.workspaceId, query.limit, cursor));
});

eventRouter.post('/', requireApiKey('publish'), async (req, res) => {
  const idempotencyKey = req.header('idempotency-key')?.trim();
  if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 128) {
    throw new AppError(400, 'Provide an Idempotency-Key header between 8 and 128 characters.', 'INVALID_IDEMPOTENCY_KEY');
  }

  const input = createEventSchema.parse(req.body);
  const result = await ingestEvent(req.apiKey!.workspaceId, idempotencyKey, input);
  res.status(result.replayed ? 200 : 202).json({
    id: result.eventId,
    type: result.eventType,
    deliveriesCreated: result.deliveriesCreated,
    replayed: result.replayed
  });
});

eventRouter.get('/:eventId', requireApiKey('read'), async (req, res) => {
  const eventId = req.params['eventId'];
  if (typeof eventId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(eventId)) {
    throw new AppError(400, 'Event ID must be a valid UUID.', 'INVALID_EVENT_ID');
  }

  const result = await getEventSummary(req.apiKey!.workspaceId, eventId);
  if (!result) throw new AppError(404, 'Event was not found.', 'EVENT_NOT_FOUND');
  res.json(result);
});
