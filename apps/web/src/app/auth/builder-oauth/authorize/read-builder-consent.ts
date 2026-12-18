import 'server-only';
import { cookies } from 'next/headers';
import type { createClient } from '@/lib/supabase/server';
import { upstreamAuthorizationBindings } from '@/schemas/builder-upstream-oauth';
import { selfServiceId } from '../../../../../tools/builder-auth/self-service-id';
import { readIntent } from '../onboarding-intent';
import { reconnectIntentCookie } from '../reconnect-intent-cookie';
import type { BuilderCallback } from './authorization';
import { readDedicatedBuilderConsent } from './read-dedicated-builder-consent';

export async function readBuilderConsent(
  supabase: Awaited<ReturnType<typeof createClient>>,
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
  if (!bindings.success) return null;
  if (bindings.data.ownerId !== actorUserId) {
    const flow = readIntent(
      (await cookies()).get(reconnectIntentCookie)?.value
    );
    if (!flow || flow.upstreamClientId !== bindings.data.clientId) return null;
    const { data, error } = await supabase.rpc('is_builder_pilot_enrolled', {
      p_enrollment: flow.intent.enrollmentId,
    });
    if (error) return null;
    if (data !== true) {
      if (!flow.selfService) return null;
      const own = await supabase.rpc('is_builder_pilot_enrolled', {
        p_enrollment: selfServiceId(flow.intent.enrollmentId, actorUserId),
      });
      if (own.error || own.data !== true) return null;
    }
  }
  return readDedicatedBuilderConsent(
    supabase.auth.oauth,
    authorizationId,
    actorUserId,
    bindings.data.clientId
  );
}
