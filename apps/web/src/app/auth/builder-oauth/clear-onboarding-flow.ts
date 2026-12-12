import 'server-only';

import { cookies } from 'next/headers';
import { onboardingCookie } from './onboarding-cookie';

export async function clearOnboardingFlow() {
  const cookieStore = await cookies();
  cookieStore.set(onboardingCookie.name, '', {
    ...onboardingCookie.options,
    maxAge: 0,
  });
}
