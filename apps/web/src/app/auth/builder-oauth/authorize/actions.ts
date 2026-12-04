'use server';

import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { upstreamAuthorizationDecision } from '@/schemas/builder-upstream-oauth';
import { continueBuilderOAuth } from '../continuation';
import { AUTHORIZATION_PATH, SITE_ORIGIN } from './authorization';
import { parseBuilderCallback } from './parse-builder-callback';
import { readBuilderConsent } from './read-builder-consent';

export async function decideBuilderOAuthAuthorization(formData: FormData) {
  if ((await headers()).get('origin') !== SITE_ORIGIN) notFound();
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) notFound();

  const parsed = upstreamAuthorizationDecision.safeParse({
    authorizationId: formData.get('authorizationId'),
    decision: formData.get('decision'),
  });
  if (
    !parsed.success ||
    formData.getAll('authorizationId').length !== 1 ||
    formData.getAll('decision').length !== 1
  )
    notFound();
  const { authorizationId, decision } = parsed.data;
  const oauth = supabase.auth.oauth;
  const consent = await readBuilderConsent(supabase, authorizationId, user.id);
  if (!consent) notFound();
  if (consent.kind === 'approved') {
    // Stopping a reconnect discards this redirect. Existing grants are managed
    // separately and this action never follows the approval URL on a stop.
    if (decision === 'deny') redirect(`${AUTHORIZATION_PATH}?cancelled=1`);
    await continueBuilderOAuth({
      kind: 'callback',
      value: consent.destination,
    });
    return;
  }

  const options = { skipBrowserRedirect: true };
  const { data, error } =
    decision === 'approve'
      ? await oauth.approveAuthorization(authorizationId, options)
      : await oauth.denyAuthorization(authorizationId, options);
  const destination = parseBuilderCallback(data?.redirect_url, decision);
  if (error || !destination) notFound();

  await continueBuilderOAuth({ kind: 'callback', value: destination });
}
