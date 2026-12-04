import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { signOnboardingApproval } from './onboarding-approval-seal';
import type { ApprovedFlow } from './onboarding-intent';

it('binds the approval seal to both the email and signed intent', () => {
  const key = 'A'.repeat(43);
  const flow = {
    email: 'owner@example.com',
    token: 'signed.intent',
  } as ApprovedFlow;
  const seal = signOnboardingApproval(flow, key);
  expect(seal).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(
    signOnboardingApproval({ ...flow, email: 'other@example.com' }, key)
  ).not.toBe(seal);
  expect(
    signOnboardingApproval({ ...flow, token: 'different.intent' }, key)
  ).not.toBe(seal);
  expect(() => signOnboardingApproval(flow, 'short')).toThrow('signing key');
});
