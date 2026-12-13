'use server';

import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { SITE_ORIGIN } from '../authorize/authorization';
import { clearOnboardingFlow } from '../clear-onboarding-flow';
import { continueBuilderOAuth } from '../continuation';
import { readIntent } from '../onboarding-intent';
import { readApprovedIntent } from '../read-approved-intent';

export async function declineBuilderOnboarding(form: FormData) {
  if ((await headers()).get('origin') !== SITE_ORIGIN) notFound();
  const flow = form.has('intent')
    ? readIntent(form.get('intent'))
    : await readApprovedIntent();
  if (!flow || form.getAll('intent').length > 1) notFound();
  await clearOnboardingFlow();
  await continueBuilderOAuth({ kind: 'cancel', value: flow.token });
}
