import 'server-only';

import { cookies } from 'next/headers';
import { signOnboardingApproval } from './onboarding-approval-seal';
import { getBuilderOnboardingConfig } from './onboarding-config';
import { onboardingCookie } from './onboarding-cookie';
import type { ApprovedFlow } from './onboarding-intent';

export async function saveApprovedIntent(flow: ApprovedFlow) {
  const config = getBuilderOnboardingConfig();
  if (!config) throw new Error('Onboarding unavailable');
  const cookieStore = await cookies();
  cookieStore.set(
    onboardingCookie.name,
    `${flow.token}.${signOnboardingApproval(flow, config.key)}${flow.selfService ? `.${Buffer.from(flow.email).toString('base64url')}` : ''}`,
    {
      ...onboardingCookie.options,
      expires: new Date(flow.intent.expiresAt),
    }
  );
}
