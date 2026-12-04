import { afterEach, expect, it, vi } from 'vitest';
import { verifyBuilderOnboardingReceipt } from '@/lib/builder-connector/verify-builder-onboarding-receipt';

const readIntent = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('./onboarding-intent', () => ({ readIntent }));

import type { ApprovedFlow } from './onboarding-intent';
import { submitOnboardingReceipt } from './submit-onboarding-receipt';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  readIntent.mockReset();
});

it('delivers a signed receipt only for a currently valid intent', async () => {
  const key = 'A'.repeat(43);
  vi.stubEnv(
    'BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID',
    'a6b7fb66-ced9-4eca-9373-3c543e031cd3'
  );
  vi.stubEnv('BACI_BUILDER_ONBOARDING_EMAIL', 'owner@example.com');
  vi.stubEnv('BACI_BUILDER_ONBOARDING_KEY', key);
  const flow = {
    token: 'signed.intent',
    email: 'owner@example.com',
    intent: {
      state: 's'.repeat(43),
      clientId: 'baci-chatgpt-builder-v1',
      enrollmentId: '7299053f-3fbf-4815-8c2b-e52d774ba2c6',
      notBefore: Date.now() - 60_000,
    },
  } as ApprovedFlow;
  const subject = '15d06ee3-18a8-4260-b14c-430f09f82da7';
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetchMock);
  readIntent.mockReturnValue(flow);
  await expect(submitOnboardingReceipt(flow, subject)).resolves.toBe(true);
  const [url, options] = fetchMock.mock.calls[0];
  expect(String(url)).toBe(
    'https://builder-auth.usebaci.com/onboarding/receipt'
  );
  expect(
    verifyBuilderOnboardingReceipt(
      JSON.parse(String(options?.body)).receipt,
      key
    )
  ).toMatchObject({ email: flow.email, subject });
  readIntent.mockReturnValue(null);
  await expect(submitOnboardingReceipt(flow, subject)).resolves.toBe(false);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
