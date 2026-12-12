import { z } from 'zod';

export const pilotEnrollmentSchema = z.strictObject({
  enrollmentId: z.uuid(),
  notBefore: z
    .number()
    .int()
    .positive()
    .refine((value) => value <= Date.now()),
  email: z
    .email()
    .max(254)
    .refine((email) => email === email.toLowerCase()),
  businessName: z.string().trim().min(2).max(200),
  requestedSlug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),
});

export type PilotEnrollment = z.infer<typeof pilotEnrollmentSchema>;
