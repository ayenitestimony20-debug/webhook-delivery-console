import { z } from 'zod';

export const createDestinationSchema = z.object({
  name: z.string().trim().min(2).max(120),
  url: z.string().url().max(2048),
  secret: z.string().min(24).max(256),
  eventTypes: z.array(z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_.-]{1,127}$/)).min(1).max(100).refine((items) => new Set(items).size === items.length, 'eventTypes must not contain duplicates'),
  timeoutMs: z.number().int().min(1000).max(30000).default(5000),
  maxAttempts: z.number().int().min(1).max(12).default(6)
});

export type CreateDestinationInput = z.infer<typeof createDestinationSchema>;
