import { z } from 'zod';
export const previewGrantRow = z.object({
  build_digest: z.string().regex(/^[a-f0-9]{64}$/),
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

export const previewLaunchResponse = z.object({
  buildId: z.uuid(),
  merchantId: z.uuid(),
  bindingId: z.uuid(),
  instanceId: z.uuid(),
  nonce: z.uuid(),
  buildDigest: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: z.int().positive(),
  src: z.url({ protocol: /^https$/ }),
  canonicalBase: z.url({ protocol: /^https$/ }),
  routes: z.array(z.object({ path: z.string(), view: z.string() })).min(1),
  bootstrap: z.looseObject({
    route: z.record(z.string(), z.unknown()),
    catalog: z.looseObject({ products: z.array(z.unknown()) }),
    capabilities: z.array(z.string()),
  }),
});
