'use server';

import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { ensureActionRateLimit } from '@/lib/ensure-action-rate-limit';
import { SITE_ORIGIN } from '../authorize/authorization';
import { authorizeVerifiedOnboarding } from '../authorize-verified-onboarding';
import { buildBuilderEmailVerification } from '../build-builder-email-verification';
import { clearOnboardingFlow } from '../clear-onboarding-flow';
import { continueBuilderOAuth } from '../continuation';
import { ONBOARDING_PATH } from '../onboarding-path';
import { createBuilderOnboardingClient } from '../onboarding-session';
import { ONBOARDING_VERIFY_PATH } from '../onboarding-verify-path';
import { readApprovedIntent } from '../read-approved-intent';

export async function verifyBuilderOnboardingEmail(form: FormData) {
  if ((await headers()).get('origin') !== SITE_ORIGIN) notFound();
  const flow = await readApprovedIntent();
  if (!flow) notFound();
  const code = form.get('code');
  const credential =
    typeof code === 'string'
      ? buildBuilderEmailVerification(flow.email, code)
      : null;
  if (!credential || form.getAll('code').length !== 1)
    redirect(`${ONBOARDING_VERIFY_PATH}&error=code`);

  const allowed = await ensureActionRateLimit('builder-onboarding-verify', {
    requests: 8,
    windowMs: 900_000,
  });
  if (!allowed) redirect(`${ONBOARDING_VERIFY_PATH}&error=rate-limit`);

  const supabase = createBuilderOnboardingClient();
  const {
    data: { user, session },
    error,
  } = await supabase.auth.verifyOtp(credential);
  if (
    error ||
    !session ||
    !user?.email_confirmed_at ||
    user.email?.toLowerCase() !== flow.email
  )
    redirect(`${ONBOARDING_VERIFY_PATH}&error=code`);
  const createdAt = Date.parse(user.created_at);
  if (
    !Number.isFinite(createdAt) ||
    createdAt < flow.intent.notBefore ||
    createdAt > Date.now() + 30_000 ||
    user.id === process.env.BACI_BUILDER_UPSTREAM_OAUTH_OWNER_ID
  ) {
    await clearOnboardingFlow();
    redirect(`${ONBOARDING_PATH}?error=connection`);
  }

  const destination = await authorizeVerifiedOnboarding(
    flow,
    supabase,
    user.id
  );
  await clearOnboardingFlow();
  // The broker may have accepted the receipt before its response was lost.
  // Restart with a fresh OAuth state instead of retrying the same approval.
  if (!destination) redirect(`${ONBOARDING_PATH}?error=connection`);
  await continueBuilderOAuth({
    kind: 'onboarding-callback',
    value: destination,
    intent: flow.token,
  });
}
