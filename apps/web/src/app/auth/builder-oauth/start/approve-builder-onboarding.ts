'use server';

import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { SITE_ORIGIN } from '../authorize/authorization';
import { readIntent } from '../onboarding-intent';
import { ONBOARDING_PATH } from '../onboarding-path';
import { ONBOARDING_VERIFY_PATH } from '../onboarding-verify-path';
import { saveApprovedIntent } from '../save-approved-intent';
import { sendVerificationEmail } from './send-verification-email';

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
  redirect(ONBOARDING_VERIFY_PATH);
}
