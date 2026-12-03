import 'server-only';
import type { createClient } from '@/lib/supabase/server';
import {
  upstreamApprovedRedirect,
  upstreamAuthorizationBindings,
  upstreamAuthorizationConsent,
} from '@/schemas/builder-upstream-oauth';

// This production-only route is the configured Supabase authorization UI.
// The registered upstream client returns exclusively to the dedicated broker.
export const SITE_ORIGIN = 'https://usebaci.com';
export const AUTHORIZATION_PATH = '/auth/builder-oauth/authorize';
export const BUILDER_CALLBACK =
  'https://builder-auth.usebaci.com/upstream/callback';
type BuilderCallback = `${typeof BUILDER_CALLBACK}${string}`;

type OAuth = Awaited<ReturnType<typeof createClient>>['auth']['oauth'];

export function readBuilderConsent(
  oauth: OAuth,
  authorizationId: string,
  actorUserId: string
): Promise<
  | { kind: 'pending' }
  | { kind: 'approved'; destination: BuilderCallback }
  | null
> {
  const bindings = upstreamAuthorizationBindings.safeParse({
    clientId: process.env.BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID,
    ownerId: process.env.BACI_BUILDER_UPSTREAM_OAUTH_OWNER_ID,
  });
  if (!bindings.success || bindings.data.ownerId !== actorUserId)
    return Promise.resolve(null);
  return readDedicatedBuilderConsent(
    oauth,
    authorizationId,
    actorUserId,
    bindings.data.clientId
  );
}

export async function readDedicatedBuilderConsent(
  oauth: OAuth,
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

export function parseBuilderCallback(
  value: string | undefined,
  decision: 'approve' | 'deny'
): BuilderCallback | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      url.origin + url.pathname !== BUILDER_CALLBACK ||
      url.username ||
      url.password ||
      url.hash
    )
      return null;
    const issuers = url.searchParams.getAll('iss');
    if (issuers.length) {
      // GoTrue v2.197.0 redirects with code or error and the request state.
      // Validate an issuer when provided by the configured Supabase Auth server.
      const upstream = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
      if (issuers.length !== 1 || issuers[0] !== `${upstream.origin}/auth/v1`)
        return null;
    }
    const params = url.searchParams;
    const allowed =
      decision === 'approve'
        ? ['code', 'state', 'iss']
        : ['error', 'error_description', 'state', 'iss'];
    if (
      !params.get('state') ||
      [...params.keys()].some(
        (name) => !allowed.includes(name) || params.getAll(name).length !== 1
      ) ||
      (decision === 'approve'
        ? !params.get('code')
        : params.get('error') !== 'access_denied')
    )
      return null;
    return `${BUILDER_CALLBACK}${url.search}`;
  } catch {
    return null;
  }
}
