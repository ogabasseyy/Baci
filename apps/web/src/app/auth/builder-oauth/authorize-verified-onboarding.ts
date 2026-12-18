import 'server-only';

import { parseBuilderCallback } from './authorize/parse-builder-callback';
import { readDedicatedBuilderConsent } from './authorize/read-dedicated-builder-consent';
import { type ApprovedFlow, readIntent } from './onboarding-intent';
import type { createBuilderOnboardingClient } from './onboarding-session';
import { startDedicatedAuthorization } from './start-dedicated-authorization';
import { submitOnboardingReceipt } from './submit-onboarding-receipt';

export async function authorizeVerifiedOnboarding(
  flow: ApprovedFlow,
  supabase: ReturnType<typeof createBuilderOnboardingClient>,
  subject: string
) {
  if (!readIntent(flow.token)) return null;
  const authorizationId = await startDedicatedAuthorization(flow);
  if (!authorizationId) return null;

  const oauth = supabase.auth.oauth;
  const consent = await readDedicatedBuilderConsent(
    oauth,
    authorizationId,
    subject,
    flow.upstreamClientId
  );
  if (!consent) return null;
  let destination: ReturnType<typeof parseBuilderCallback>;
  if (consent.kind === 'pending') {
    const { data, error } = await oauth.approveAuthorization(authorizationId, {
      skipBrowserRedirect: true,
    });
    if (error) return null;
    destination = parseBuilderCallback(data?.redirect_url, 'approve');
  } else {
    destination = consent.destination;
  }
  if (
    !destination ||
    new URL(destination).searchParams.get('state') !== flow.intent.state
  )
    return null;
  return (await submitOnboardingReceipt(flow, subject)) ? destination : null;
}
