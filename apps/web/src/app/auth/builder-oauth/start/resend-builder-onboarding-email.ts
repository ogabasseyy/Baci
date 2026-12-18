'use server';

import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { SITE_ORIGIN } from '../authorize/authorization';
import { ONBOARDING_VERIFY_PATH } from '../onboarding-verify-path';
import { readApprovedIntent } from '../read-approved-intent';
import { sendVerificationEmail } from './send-verification-email';

export async function resendBuilderOnboardingEmail() {
  if ((await headers()).get('origin') !== SITE_ORIGIN) notFound();
  const flow = await readApprovedIntent();
  if (!flow) notFound();

  const error = await sendVerificationEmail(flow.email, false);
  if (error) redirect(`${ONBOARDING_VERIFY_PATH}&error=${error}`);
  redirect(`${ONBOARDING_VERIFY_PATH}&resent=1`);
}
