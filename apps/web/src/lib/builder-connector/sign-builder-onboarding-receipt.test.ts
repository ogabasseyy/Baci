import { expect, it } from 'vitest';
import { signBuilderOnboardingReceipt } from './sign-builder-onboarding-receipt';
import { verifyBuilderOnboardingReceipt } from './verify-builder-onboarding-receipt';

it('signs a receipt bound to the subject and email', () => {
  const key = Buffer.alloc(32, 1).toString('base64url');
  const claims = {
    state: 's'.repeat(43),
    clientId: 'baci-chatgpt-builder-v1',
    enrollmentId: '6077fb85-902c-4980-bbac-1b5dfc0942e1',
    notBefore: Date.now() - 1,
    subject: '9148021d-68af-4d6a-b81a-eba0cf2c580f',
    email: 'fresh@example.com',
  };
  expect(
    verifyBuilderOnboardingReceipt(
      signBuilderOnboardingReceipt(claims, key),
      key
    )
  ).toMatchObject(claims);
  expect(() =>
    signBuilderOnboardingReceipt({ ...claims, email: 'invalid' }, key)
  ).toThrow('proof');
});
