import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../shared.js';
import { requireApiKey } from '../auth/api-key.middleware.js';
import { getDeliveryAttempts } from './delivery.service.js';

export const deliveryRouter = Router();

deliveryRouter.get('/:deliveryId/attempts', requireApiKey('read'), async (req, res) => {
  const deliveryId = z.string().uuid().safeParse(req.params['deliveryId']);
  if (!deliveryId.success) {
    throw new AppError(400, 'Delivery ID must be a valid UUID.', 'INVALID_DELIVERY_ID');
  }

  const result = await getDeliveryAttempts(req.apiKey!.workspaceId, deliveryId.data);
  if (!result) throw new AppError(404, 'Delivery was not found.', 'DELIVERY_NOT_FOUND');
  res.json(result);
});
