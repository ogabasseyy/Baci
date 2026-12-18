import { z } from 'zod';

export const paystackMinorIntSchema = z.union([
  z.number().int().nonnegative().refine(Number.isSafeInteger),
  z
    .string()
    .trim()
    .regex(/^\d{1,15}$/)
    .transform(Number)
    .refine(Number.isSafeInteger),
]);

export const paystackIdNumberSchema = z.union([
  z.number().int().positive().refine(Number.isSafeInteger),
  z
    .string()
    .trim()
    .regex(/^[1-9][0-9]*$/)
    .transform(Number)
    .refine(Number.isSafeInteger),
]);
