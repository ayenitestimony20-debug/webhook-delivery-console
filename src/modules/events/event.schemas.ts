import { z } from 'zod';

const jsonValue: z.ZodType<unknown> = z.unknown();

export const createEventSchema = z.object({
  type: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_.-]{1,127}$/),
  data: z.record(z.string(), jsonValue)
});

export type CreateEventInput = z.infer<typeof createEventSchema>;
