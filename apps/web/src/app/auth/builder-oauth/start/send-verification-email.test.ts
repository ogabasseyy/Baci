import { expect, it } from 'vitest';
import { actionTest } from './start-actions.test-support';

const { sendVerificationEmail } = await import('./send-verification-email');

it('stops a rate-limited request before reaching Supabase', async () => {
  actionTest.mocks.ensureActionRateLimit.mockResolvedValueOnce(false);
  await expect(sendVerificationEmail(actionTest.email, false)).resolves.toBe(
    'rate-limit'
  );
  expect(actionTest.mocks.signInWithOtp).not.toHaveBeenCalled();
});
