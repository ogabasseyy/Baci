import 'server-only';

import { timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { onboardingEmailSchema } from '@/schemas/builder-onboarding-config';
import { signOnboardingApproval } from './onboarding-approval-seal';
import { getBuilderOnboardingConfig } from './onboarding-config';
import { onboardingCookie } from './onboarding-cookie';
import { readIntent } from './onboarding-intent';

export async function readApprovedIntent() {
  const config = getBuilderOnboardingConfig();
  const cookie = (await cookies()).get(onboardingCookie.name)?.value;
  if (!config || !cookie) return null;
  const [payload, signature, seal, address, extra] = cookie.split('.');
  if (!payload || !signature || !seal || extra !== undefined) return null;
  const flow = readIntent(`${payload}.${signature}`);
  if (!flow || !/^[A-Za-z0-9_-]{43}$/.test(seal)) return null;
  if (flow.selfService) {
    if (!address || !/^[A-Za-z0-9_-]{1,340}$/.test(address)) return null;
    const email = onboardingEmailSchema.safeParse(
      Buffer.from(address, 'base64url').toString()
    ).data;
    if (!email || Buffer.from(email).toString('base64url') !== address)
      return null;
    flow.email = email;
  } else if (address !== undefined) return null;
  const approved = timingSafeEqual(
    Buffer.from(signOnboardingApproval(flow, config.key)),
    Buffer.from(seal)
  );
  return approved ? flow : null;
}
