import 'server-only';
import {
  upstreamApprovedRedirect,
  upstreamAuthorizationConsent,
} from '@/schemas/builder-upstream-oauth';
import {
  BUILDER_CALLBACK,
  type BuilderCallback,
  type BuilderOAuth,
} from './authorization';
import { parseBuilderCallback } from './parse-builder-callback';

export async function readDedicatedBuilderConsent(
  oauth: BuilderOAuth,
  authorizationId: string,
  actorUserId: string,
  clientId: string
): Promise<
  | { kind: 'pending' }
  | { kind: 'approved'; destination: BuilderCallback }
  | null
> {
  const { data, error } = await oauth.getAuthorizationDetails(authorizationId);
  if (error || !data) return null;
  const details = upstreamAuthorizationConsent.safeParse(data);
  if (
    details.success &&
    details.data.authorization_id === authorizationId &&
    details.data.client.id === clientId &&
    details.data.user.id === actorUserId &&
    details.data.redirect_uri === BUILDER_CALLBACK
  )
    return { kind: 'pending' };

  // GoTrue can return an auto-approved code without client metadata.
  // Callers pin the actor and callback. Only the broker verifies the
  // code's client binding, by exchanging it as the dedicated Supabase client.
  // Keep the callback exclusive to that upstream OAuth registration.
  const approved = upstreamApprovedRedirect.safeParse(data);
  if (!approved.success) return null;
  const destination = parseBuilderCallback(
    approved.data.redirect_url,
    'approve'
  );
  return destination ? { kind: 'approved', destination } : null;
}
