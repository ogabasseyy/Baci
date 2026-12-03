import { z } from 'zod';

// Supabase sends this opaque ID to the authorization UI, separate from the
// UUIDs identifying the OAuth client and signed-in user.
export const upstreamAuthorizationId = z
  .string()
  .length(32)
  .regex(/^[a-z0-9]+$/);

export const upstreamAuthorizationBindings = z.object({
  clientId: z.uuid(),
  ownerId: z.uuid(),
});

export const upstreamAuthorizationDecision = z.object({
  authorizationId: upstreamAuthorizationId,
  decision: z.enum(['approve', 'deny']),
});

export const upstreamAuthorizationConsent = z.object({
  authorization_id: upstreamAuthorizationId,
  redirect_uri: z.url(),
  client: z.object({ id: z.uuid() }),
  user: z.object({ id: z.uuid() }),
  scope: z.literal('openid'),
});

// Redirect-only responses may acquire extra metadata. Pending authorization
// fields must still pass the dedicated client, actor, scope and callback checks.
export const upstreamApprovedRedirect = z.object({
  redirect_url: z.string().max(8192).url(),
  authorization_id: z.never().optional(),
  client: z.never().optional(),
  user: z.never().optional(),
  redirect_uri: z.never().optional(),
  scope: z.never().optional(),
});
