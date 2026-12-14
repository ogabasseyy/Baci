import { z } from 'zod';
export const previewGrantRow = z.object({
  experience_jobs: z.object({
    connection_id: z.uuid(),
    grant_version: z.int().positive(),
  }),
});
export const previewTicketClaims = z.strictObject({
  actorUserId: z.uuid(),
  connectionId: z.uuid(),
  grantVersion: z.int().positive(),
  expiresAt: z.int().positive(),
  nonce: z.uuid(),
});
export const previewConnection = z.object({
  actorUserId: z.uuid(),
  connectionId: z.uuid(),
  grantVersion: z.int().positive(),
  allowedMerchantIds: z.array(z.uuid()).length(1),
  scopes: z.array(z.string()),
  status: z.literal('active'),
  revokedAt: z.null(),
  expiresAt: z.iso.datetime({ offset: true }),
});
