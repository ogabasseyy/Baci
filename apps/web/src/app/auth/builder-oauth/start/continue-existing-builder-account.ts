'use server';

import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { SITE_ORIGIN } from '../authorize/authorization';
import { clearOnboardingFlow } from '../clear-onboarding-flow';
import { continueBuilderOAuth } from '../continuation';
import { readIntent } from '../onboarding-intent';

export async function continueExistingBuilderAccount(form: FormData) {
  if ((await headers()).get('origin') !== SITE_ORIGIN) notFound();
  const flow = readIntent(form.get('intent'));
  if (!flow || form.getAll('intent').length !== 1) notFound();
  await clearOnboardingFlow();
  await continueBuilderOAuth({ kind: 'existing', value: flow.token });
}
