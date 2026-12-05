import z from 'zod';
import { eventSchema } from './storefront-agent-ui-event';

export const responseSchema = z
  .object({
    events: z.array(eventSchema).max(3),
    text: z.string().trim().min(1).max(100_000),
    version: z.literal(1),
  })
  .strict();
