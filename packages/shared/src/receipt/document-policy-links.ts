import { z } from 'zod';

const publicPolicyUrl = z.url({ protocol: /^https?$/ }).pipe(
  z.string().refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password;
  }, 'Policy links must not include credentials')
);

// An invalid optional URL must not hide the other published policies.
const optionalPolicyUrl = publicPolicyUrl.optional().catch(undefined);

export const DocumentPolicyLinksSchema = z.object({
  receiptPolicyLinks: z
    .object({
      warranty: optionalPolicyUrl,
      returns: optionalPolicyUrl,
    })
    .optional(),
  proformaPolicyLinks: z
    .object({
      terms: optionalPolicyUrl,
      returns: optionalPolicyUrl,
    })
    .optional(),
});

export type DocumentPolicyLinks = z.infer<typeof DocumentPolicyLinksSchema>;
