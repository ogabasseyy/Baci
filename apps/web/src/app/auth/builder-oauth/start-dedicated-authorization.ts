import 'server-only';

import { upstreamAuthorizationId } from '@/schemas/builder-upstream-oauth';
import { AUTHORIZATION_PATH, SITE_ORIGIN } from './authorize/authorization';
import type { ApprovedFlow } from './onboarding-intent';

export async function startDedicatedAuthorization(flow: ApprovedFlow) {
  try {
    const response = await fetch(flow.intent.authorizationUrl, {
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    const location = response.headers.get('location');
    if (response.status !== 302 || !location) return null;
    const target = new URL(location);
    if (
      target.origin !== SITE_ORIGIN ||
      target.pathname !== AUTHORIZATION_PATH ||
      target.hash ||
      target.username ||
      target.password ||
      target.searchParams.size !== 1
    )
      return null;
    const id = upstreamAuthorizationId.safeParse(
      target.searchParams.get('authorization_id')
    );
    return id.success ? id.data : null;
  } catch {
    return null;
  }
}
