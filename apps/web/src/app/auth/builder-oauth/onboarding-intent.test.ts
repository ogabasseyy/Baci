import { afterEach, expect, it, vi } from 'vitest';
import { signBuilderOnboardingIntent } from '@/lib/builder-connector/sign-builder-onboarding-intent';

vi.mock('server-only', () => ({}));

import { readIntent } from './onboarding-intent';

afterEach(() => vi.unstubAllEnvs());

it('accepts only a signed intent for the dedicated client and authorization URL', () => {
  const key = 'A'.repeat(43);
  const clientId = 'a6b7fb66-ced9-4eca-9373-3c543e031cd3';
  vi.stubEnv('BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID', clientId);
  vi.stubEnv('BACI_BUILDER_ONBOARDING_EMAIL', 'owner@example.com');
  vi.stubEnv('BACI_BUILDER_ONBOARDING_KEY', key);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  const state = 's'.repeat(43);
  const url = new URL('https://project.supabase.co/auth/v1/oauth/authorize');
  url.search = new URLSearchParams({
    client_id: clientId,
    code_challenge: 'c'.repeat(43),
    code_challenge_method: 'S256',
    nonce: 'n'.repeat(43),
    prompt: 'consent',
    redirect_uri: 'https://builder-auth.usebaci.com/upstream/callback',
    response_type: 'code',
    scope: 'openid',
    state,
  }).toString();
  const sign = (client = 'baci-chatgpt-builder-v1') =>
    signBuilderOnboardingIntent(
      {
        clientId: client,
        state,
        authorizationUrl: url.href,
        enrollmentId: '7299053f-3fbf-4815-8c2b-e52d774ba2c6',
        notBefore: Date.now() - 60_000,
      },
      key
    );
  expect(readIntent(sign())?.email).toBe('owner@example.com');
  expect(readIntent(sign('baci-muse-builder-v1'))?.intent.clientId).toBe(
    'baci-muse-builder-v1'
  );
  const partner = 'baci-antigravity-builder-v1';
  vi.stubEnv('BACI_BUILDER_ANTIGRAVITY_ENABLED', undefined);
  expect(readIntent(sign(partner))).toBeNull();
  vi.stubEnv('BACI_BUILDER_ANTIGRAVITY_ENABLED', 'true');
  expect(readIntent(sign(partner))?.intent.clientId).toBe(partner);
  expect(readIntent(sign('unknown-client'))).toBeNull();
  url.searchParams.set('prompt', 'none');
  expect(readIntent(sign())).toBeNull();
  expect(readIntent('unsigned')).toBeNull();
});
