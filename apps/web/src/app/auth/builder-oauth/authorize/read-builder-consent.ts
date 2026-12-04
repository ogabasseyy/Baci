import 'server-only';
import { upstreamAuthorizationBindings } from '@/schemas/builder-upstream-oauth';
import type { BuilderCallback, BuilderOAuth } from './authorization';
import { readDedicatedBuilderConsent } from './read-dedicated-builder-consent';

export function readBuilderConsent(
  oauth: BuilderOAuth,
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
