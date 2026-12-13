import { expect, it } from 'vitest';
import { signBuilderOnboardingReceipt } from './sign-builder-onboarding-receipt';
import { verifyBuilderOnboardingIntent } from './verify-builder-onboarding-intent';

it('rejects a receipt token when verifying an intent', () => {
  const key = Buffer.alloc(32, 1).toString('base64url');
  const receipt = signBuilderOnboardingReceipt(
    {
      state: 's'.repeat(43),
      clientId: 'baci-chatgpt-builder-v1',
      enrollmentId: '6077fb85-902c-4980-bbac-1b5dfc0942e1',
      notBefore: Date.now() - 1,
      subject: '9148021d-68af-4d6a-b81a-eba0cf2c580f',
      email: 'fresh@example.com',
    },
    key
  );
  expect(() => verifyBuilderOnboardingIntent(receipt, key)).toThrow('proof');
});
