import { expect, it, vi } from 'vitest';
import { signBuilderOnboardingReceipt } from './sign-builder-onboarding-receipt';
import { verifyBuilderOnboardingReceipt } from './verify-builder-onboarding-receipt';

it('rejects a receipt after its five-minute lifetime', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(Date.UTC(2026, 11, 3));
    const key = Buffer.alloc(32, 1).toString('base64url');
    const token = signBuilderOnboardingReceipt(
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
    vi.setSystemTime(Date.now() + 300_000);
    expect(() => verifyBuilderOnboardingReceipt(token, key)).toThrow('proof');
  } finally {
    vi.useRealTimers();
  }
});
