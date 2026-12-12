import 'server-only';

import { signBuilderOnboardingReceipt } from '@/lib/builder-connector/sign-builder-onboarding-receipt';
import { BUILDER_CALLBACK } from './authorize/authorization';
import { getBuilderOnboardingConfig } from './onboarding-config';
import { type ApprovedFlow, readIntent } from './onboarding-intent';

export async function submitOnboardingReceipt(
  flow: ApprovedFlow,
  subject: string
) {
  const config = getBuilderOnboardingConfig();
  if (!config || !readIntent(flow.token)) return false;
  try {
    const receipt = signBuilderOnboardingReceipt(
      {
        state: flow.intent.state,
        subject,
        email: flow.email,
        clientId: flow.intent.clientId,
        enrollmentId: flow.intent.enrollmentId,
        notBefore: flow.intent.notBefore,
      },
      config.key
    );
    const response = await fetch(
      new URL('/onboarding/receipt', BUILDER_CALLBACK),
      {
        method: 'POST',
        body: JSON.stringify({ receipt }),
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      }
    );
    return response.status === 204;
  } catch {
    return false;
  }
}
