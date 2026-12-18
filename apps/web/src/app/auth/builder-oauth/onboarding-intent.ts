import 'server-only';

import { directoryClients } from '@/lib/builder-connector/directory-clients';
import { verifyBuilderOnboardingIntent } from '@/lib/builder-connector/verify-builder-onboarding-intent';
import { BUILDER_CALLBACK } from './authorize/authorization';
import { getBuilderOnboardingConfig } from './onboarding-config';

type Intent = ReturnType<typeof verifyBuilderOnboardingIntent>;
export type ApprovedFlow = {
  intent: Intent;
  email: string;
  selfService?: boolean;
  token: string;
  upstreamClientId: string;
};

function isDedicatedAuthorization(intent: Intent, clientId: string) {
  const url = new URL(intent.authorizationUrl);
  const upstream = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
  const params = url.searchParams;
  const required = {
    client_id: clientId,
    code_challenge_method: 'S256',
    prompt: 'consent',
    redirect_uri: BUILDER_CALLBACK,
    response_type: 'code',
    scope: 'openid',
    state: intent.state,
  };
  return (
    (intent.clientId === 'baci-chatgpt-builder-v1' ||
      intent.clientId === 'baci-muse-builder-v1' ||
      directoryClients().some((client) => client.id === intent.clientId)) &&
    url.origin === upstream.origin &&
    url.pathname === '/auth/v1/oauth/authorize' &&
    !url.username &&
    !url.password &&
    !url.hash &&
    params.size === Object.keys(required).length + 2 &&
    Object.entries(required).every(
      ([name, value]) => params.get(name) === value
    ) &&
    /^[A-Za-z0-9_-]{43}$/.test(params.get('code_challenge') ?? '') &&
    /^[A-Za-z0-9_-]{43}$/.test(params.get('nonce') ?? '')
  );
}

export function readIntent(token: unknown): ApprovedFlow | null {
  const config = getBuilderOnboardingConfig();
  if (!config || typeof token !== 'string' || token.length > 4096) return null;
  try {
    const intent = verifyBuilderOnboardingIntent(token, config.key);
    if (!isDedicatedAuthorization(intent, config.clientId)) return null;
    return {
      intent,
      email: config.email,
      ...(process.env.BACI_BUILDER_SELF_SERVICE === 'true'
        ? { selfService: true }
        : {}),
      token,
      upstreamClientId: config.clientId,
    };
  } catch {
    return null;
  }
}
