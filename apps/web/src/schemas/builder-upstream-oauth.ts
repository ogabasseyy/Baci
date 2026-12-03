import { z } from 'zod';

// GoTrue v2.197.0 creates this opaque ID with SecureAlphanumeric(32).
// Accept the observed hosted lowercase alphanumeric form without decoding it.
// The registered OAuth client and signed-in user use separate UUIDs.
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
  redirect_url: z.url().max(8192),
  authorization_id: z.never().optional(),
  client: z.never().optional(),
  user: z.never().optional(),
  redirect_uri: z.never().optional(),
  scope: z.never().optional(),
});

export const builderOnboardingConfigSchema = z.object({
  clientId: z.uuid(),
  email: z.email().max(254),
  key: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

const continuationValue = z.string().min(1).max(4096);
export const builderContinuationSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.enum(['callback', 'existing', 'cancel']),
    value: continuationValue,
  }),
  z.strictObject({
    kind: z.literal('onboarding-callback'),
    value: continuationValue,
    intent: continuationValue,
  }),
]);
export type BuilderContinuation = z.infer<typeof builderContinuationSchema>;
