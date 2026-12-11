import { z } from 'zod';

export const santaCustomerEmail = z.email().max(254);

export const santaChatSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(10000),
      })
    )
    .min(1)
    .max(50),
  customerEmail: z.preprocess((value) => {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim().toLowerCase();
    return trimmed || undefined;
  }, santaCustomerEmail.optional()),
});
