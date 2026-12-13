import { expect, it, vi } from 'vitest';

const set = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: async () => ({ set }) }));

import type { ApprovedFlow } from './onboarding-intent';
import { saveApprovedIntent } from './save-approved-intent';

it('sets a host-only approval cookie that expires with the signed intent', async () => {
  vi.stubEnv(
    'BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID',
    'a6b7fb66-ced9-4eca-9373-3c543e031cd3'
  );
  vi.stubEnv('BACI_BUILDER_ONBOARDING_EMAIL', 'owner@example.com');
  vi.stubEnv('BACI_BUILDER_ONBOARDING_KEY', 'A'.repeat(43));
  const expiresAt = Date.now() + 60_000;
  const flow = {
    email: 'owner@example.com',
    token: 'signed.intent',
    intent: { expiresAt },
  } as ApprovedFlow;
  try {
    await saveApprovedIntent(flow);
    expect(set).toHaveBeenCalledWith(
      '__Host-baci-builder-pilot-intent',
      expect.stringMatching(/^signed\.intent\.[A-Za-z0-9_-]{43}$/),
      expect.objectContaining({
        secure: true,
        httpOnly: true,
        sameSite: 'lax',
        expires: new Date(expiresAt),
      })
    );
    vi.stubEnv('BACI_BUILDER_ONBOARDING_KEY', 'invalid');
    await expect(saveApprovedIntent(flow)).rejects.toThrow(
      'Onboarding unavailable'
    );
  } finally {
    vi.unstubAllEnvs();
    set.mockReset();
  }
});
