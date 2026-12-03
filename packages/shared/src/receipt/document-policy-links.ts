import { z } from 'zod';

const publicPolicyUrl = z.url({ protocol: /^https?$/ }).pipe(
  z.string().refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password;
  }, 'Policy links must not include credentials')
);

export const DocumentPolicyLinksSchema = z.object({
  receiptPolicyLinks: z
    .object({
      warranty: publicPolicyUrl.optional(),
      returns: publicPolicyUrl.optional(),
    })
    .optional(),
  proformaPolicyLinks: z
    .object({
      terms: publicPolicyUrl.optional(),
      returns: publicPolicyUrl.optional(),
    })
    .optional(),
});

export type DocumentPolicyLinks = z.infer<typeof DocumentPolicyLinksSchema>;
