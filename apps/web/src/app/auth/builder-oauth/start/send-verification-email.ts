import { ensureActionRateLimit } from '@/lib/ensure-action-rate-limit';
import { SITE_ORIGIN } from '../authorize/authorization';
import { createBuilderOnboardingClient } from '../onboarding-session';
import { ONBOARDING_VERIFY_PATH } from '../onboarding-verify-path';

export async function sendVerificationEmail(
  email: string,
  createNewUser: boolean
) {
  const allowed = await ensureActionRateLimit('builder-onboarding-send', {
    requests: 3,
    windowMs: 900_000,
  });
  if (!allowed) return 'rate-limit';
  const supabase = createBuilderOnboardingClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      shouldCreateUser: createNewUser,
      emailRedirectTo: `${SITE_ORIGIN}${ONBOARDING_VERIFY_PATH}`,
    },
  });
  return error ? 'delivery' : null;
}
