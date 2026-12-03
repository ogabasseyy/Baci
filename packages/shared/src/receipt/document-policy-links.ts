import { z } from 'zod';

export const DocumentPolicyLinksSchema = z.object({
  receiptPolicyLinks: z
    .object({
      warranty: z.string().optional(),
      returns: z.string().optional(),
    })
    .optional(),
  proformaPolicyLinks: z
    .object({
      terms: z.string().optional(),
      returns: z.string().optional(),
    })
    .optional(),
});

export type DocumentPolicyLinks = z.infer<typeof DocumentPolicyLinksSchema>;
