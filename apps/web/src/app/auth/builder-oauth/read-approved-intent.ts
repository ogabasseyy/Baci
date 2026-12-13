import 'server-only';

import { timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { signOnboardingApproval } from './onboarding-approval-seal';
import { getBuilderOnboardingConfig } from './onboarding-config';
import { onboardingCookie } from './onboarding-cookie';
import { readIntent } from './onboarding-intent';

export async function readApprovedIntent() {
  const config = getBuilderOnboardingConfig();
  const cookie = (await cookies()).get(onboardingCookie.name)?.value;
  if (!config || !cookie) return null;
  const [payload, signature, seal, extra] = cookie.split('.');
  if (!payload || !signature || !seal || extra !== undefined) return null;
  const flow = readIntent(`${payload}.${signature}`);
  if (!flow || !/^[A-Za-z0-9_-]{43}$/.test(seal)) return null;
  const approved = timingSafeEqual(
    Buffer.from(signOnboardingApproval(flow, config.key)),
    Buffer.from(seal)
  );
  return approved ? flow : null;
}
