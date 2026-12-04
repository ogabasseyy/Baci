import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { test } from 'node:test';
import { completeOnboardingInteraction } from './complete-onboarding-interaction.ts';

const subject = '00000000-0000-4000-8000-000000000002';
const merchantId = '00000000-0000-4000-8000-000000000003';

test('reuses only the exact enrolled owner and currently owned merchant', async () => {
  const decisions: unknown[] = [];
  const verifyApprovedOnboarding = async () => null;
  const deps = {
    verifyApprovedOnboarding,
    readEnrolledTarget: async () => ({ actorUserId: subject, merchantId }),
    supabase: {
      url: 'https://fixture.supabase.co',
      anonKey: 'public-fixture',
      fetchImpl: async (input: URL | RequestInfo) => {
        const url = new URL(String(input));
        if (url.pathname === '/auth/v1/user')
          return Response.json({ id: subject });
        assert.equal(url.searchParams.get('user_id'), `eq.${subject}`);
        assert.equal(url.searchParams.get('id'), `eq.${merchantId}`);
        return Response.json([{ id: merchantId }]);
      },
    },
  };
  const req = { method: 'GET' } as IncomingMessage;
  const res = {} as ServerResponse;
  const details = {} as Parameters<typeof completeOnboardingInteraction>[2];
  const pending = {
    uid: 'onboarding',
    transaction: {},
    stage: 'consent' as const,
    subject,
    tokens: {
      accessToken: 'linked-token',
      refreshToken: 'refresh-token',
      expiresAt: Date.now() + 600_000,
    },
    onboardingState: 'verified-state',
    onboardingClientId: 'chatgpt',
    onboardingScope: 'openid storefront.read storefront.write',
  };
  const finish = async (...args: unknown[]) => {
    decisions.push(args.at(-1));
  };
  await completeOnboardingInteraction(
    req,
    res,
    details,
    pending,
    'chatgpt',
    pending.onboardingScope,
    deps,
    finish as Parameters<typeof completeOnboardingInteraction>[7]
  );
  assert.deepEqual(decisions, [
    {
      scopes: ['storefront.read', 'storefront.write'],
      allowedMerchantIds: [merchantId],
      allowCreateStore: false,
    },
  ]);
  await assert.rejects(
    completeOnboardingInteraction(
      req,
      res,
      details,
      { ...pending, subject: '00000000-0000-4000-8000-000000000009' },
      'chatgpt',
      pending.onboardingScope,
      deps,
      finish as Parameters<typeof completeOnboardingInteraction>[7]
    ),
    /Reconnect Baci/
  );
  assert.equal(decisions.length, 1);
});
