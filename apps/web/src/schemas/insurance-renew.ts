import { z } from 'zod';

export const insuranceRenewSchema = z
  .object({
    policyId: z.string().uuid(),
    previewOnly: z.boolean().optional().default(false),
    idempotencyKey: z
      .string()
      .trim()
      .min(8)
      .max(128)
      .regex(/^[A-Za-z0-9._:-]+$/)
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.previewOnly && !data.idempotencyKey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['idempotencyKey'],
        message: 'idempotencyKey is required when initiating a policy renewal',
      });
    }
  });

export type InsuranceRenewInput = z.infer<typeof insuranceRenewSchema>;
