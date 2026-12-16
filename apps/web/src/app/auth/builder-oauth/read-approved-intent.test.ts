import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), readIntent: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: mocks.get }) }));
vi.mock('./onboarding-intent', () => ({ readIntent: mocks.readIntent }));

import { signOnboardingApproval } from './onboarding-approval-seal';
import { readApprovedIntent } from './read-approved-intent';

it('accepts only an approval cookie sealed to the current email and intent', async () => {
  const key = 'A'.repeat(43);
  vi.stubEnv(
    'BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID',
    'a6b7fb66-ced9-4eca-9373-3c543e031cd3'
  );
  vi.stubEnv('BACI_BUILDER_ONBOARDING_EMAIL', 'owner@example.com');
  vi.stubEnv('BACI_BUILDER_ONBOARDING_KEY', key);
  const flow = { email: 'owner@example.com', token: 'signed.intent' };
  mocks.readIntent.mockReturnValue(flow);
  mocks.get.mockReturnValue({
    value: `${flow.token}.${signOnboardingApproval(flow as never, key)}`,
  });
  try {
    await expect(readApprovedIntent()).resolves.toEqual(flow);
    vi.stubEnv('BACI_BUILDER_ONBOARDING_EMAIL', 'other@example.com');
    mocks.readIntent.mockReturnValue({ ...flow, email: 'other@example.com' });
    await expect(readApprovedIntent()).resolves.toBeNull();
    mocks.get.mockReturnValue({ value: 'signed.intent.invalid' });
    await expect(readApprovedIntent()).resolves.toBeNull();
  } finally {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  }
});

it('rejects an email substitution after a self-service approval', async () => {
  const key = 'A'.repeat(43);
  vi.stubEnv(
    'BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID',
    'a6b7fb66-ced9-4eca-9373-3c543e031cd3'
  );
  vi.stubEnv('BACI_BUILDER_ONBOARDING_EMAIL', 'owner@example.com');
  vi.stubEnv('BACI_BUILDER_ONBOARDING_KEY', key);
  try {
    const flow = {
      email: 'fresh@example.com',
      token: 'signed.intent',
      selfService: true,
    };
    const prefix = `${flow.token}.${signOnboardingApproval(flow as never, key)}.`;
    mocks.readIntent.mockImplementation(() => ({
      ...flow,
      email: 'owner@example.com',
    }));
    for (const email of [flow.email, 'different@example.com']) {
      mocks.get.mockReturnValue({
        value: prefix + Buffer.from(email).toString('base64url'),
      });
      expect(await readApprovedIntent()).toEqual(
        email === flow.email ? flow : null
      );
    }
  } finally {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  }
});
