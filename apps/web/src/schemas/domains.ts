import { z } from 'zod';

const domainRegex =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.(?:[a-z]{2,63}|xn--[a-z0-9]{1,59})$/i;

export const createDomainSchema = z.object({
  domain: z
    .string()
    .min(1)
    .max(253)
    .refine((value) => domainRegex.test(value), {
      error: 'Invalid domain format',
    }),
  isPrimary: z.boolean().optional(),
});

export const domainActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update_nameservers'),
    data: z.object({
      nameserver1: z.string(),
      nameserver2: z.string(),
      nameserver3: z.string().optional(),
      nameserver4: z.string().optional(),
      nameserver5: z.string().optional(),
    }),
  }),
  z.object({
    action: z.literal('update_lock'),
    data: z.object({
      lock: z.boolean(),
    }),
  }),
]);

export type CreateDomainInput = z.infer<typeof createDomainSchema>;
