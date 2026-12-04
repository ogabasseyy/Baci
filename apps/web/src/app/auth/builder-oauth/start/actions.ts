'use server';

import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { ensureActionRateLimit } from '@/lib/ensure-action-rate-limit';
import { SITE_ORIGIN } from '../authorize/authorization';
import { authorizeVerifiedOnboarding } from '../authorize-verified-onboarding';
import { buildBuilderEmailVerification } from '../build-builder-email-verification';
import { clearOnboardingFlow } from '../clear-onboarding-flow';
import { continueBuilderOAuth } from '../continuation';
import { readIntent } from '../onboarding-intent';
import { ONBOARDING_PATH } from '../onboarding-path';
import { createBuilderOnboardingClient } from '../onboarding-session';
import { readApprovedIntent } from '../read-approved-intent';
import { saveApprovedIntent } from '../save-approved-intent';

const verifyPath = `${ONBOARDING_PATH}?stage=verify` as const;

async function sendVerificationEmail(email: string, createNewUser: boolean) {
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
      emailRedirectTo: `${SITE_ORIGIN}${verifyPath}`,
    },
  });
  return error ? 'delivery' : null;
}

export async function approveBuilderOnboarding(form: FormData) {
  if ((await headers()).get('origin') !== SITE_ORIGIN) notFound();
  const flow = readIntent(form.get('intent'));
  const email = form.get('email');
  if (
    !flow ||
    typeof email !== 'string' ||
    email.trim().toLowerCase() !== flow.email ||
    form.getAll('intent').length !== 1 ||
    form.getAll('email').length !== 1
  )
    notFound();
  const error = await sendVerificationEmail(flow.email, true);
  if (error) redirect(`${ONBOARDING_PATH}?error=${error}`);

  await saveApprovedIntent(flow);
  redirect(verifyPath);
}

export async function resendBuilderOnboardingEmail() {
  if ((await headers()).get('origin') !== SITE_ORIGIN) notFound();
  const flow = await readApprovedIntent();
  if (!flow) notFound();

  const error = await sendVerificationEmail(flow.email, false);
  if (error) redirect(`${verifyPath}&error=${error}`);
  redirect(`${verifyPath}&resent=1`);
}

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
    redirect(`${verifyPath}&error=code`);

  const allowed = await ensureActionRateLimit('builder-onboarding-verify', {
    requests: 8,
    windowMs: 900_000,
  });
  if (!allowed) redirect(`${verifyPath}&error=rate-limit`);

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
    redirect(`${verifyPath}&error=code`);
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

export async function continueExistingBuilderAccount(form: FormData) {
  if ((await headers()).get('origin') !== SITE_ORIGIN) notFound();
  const flow = readIntent(form.get('intent'));
  if (!flow || form.getAll('intent').length !== 1) notFound();
  await clearOnboardingFlow();
  await continueBuilderOAuth({ kind: 'existing', value: flow.token });
}

export async function declineBuilderOnboarding(form: FormData) {
  if ((await headers()).get('origin') !== SITE_ORIGIN) notFound();
  const flow = form.has('intent')
    ? readIntent(form.get('intent'))
    : await readApprovedIntent();
  if (!flow || form.getAll('intent').length > 1) notFound();
  await clearOnboardingFlow();
  await continueBuilderOAuth({ kind: 'cancel', value: flow.token });
}
