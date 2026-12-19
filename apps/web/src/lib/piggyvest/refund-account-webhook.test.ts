import { afterEach, expect, it, vi } from 'vitest';
import { recordRefundIdentification } from './refund-account-webhook';

const execute = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('./primary-wallet-executor', () => ({
  createPrimaryWalletExecutor: () => execute,
}));
vi.mock('./primary-wallet-runtime', () => ({
  readPrimaryWalletRuntimeDrain: () => ({
    onboarding: {
      environment: 'staging',
      integrationId: 'fixture',
      fingerprintKey: 'synthetic',
    },
  }),
}));
const payload = {
  event: 'customeridentification.success',
  data: {
    customer_code: 'CUS_test',
    identification: {
      type: 'bank_account',
      country: 'NG',
      account_number: '123****789',
      bank_code: '007',
      bvn: '123*****901',
    },
  },
};
afterEach(() => {
  vi.unstubAllEnvs();
  execute.mockReset();
});
it('ignores unrelated validation when registration is not configured', async () => {
  vi.stubEnv('REFUND_ACCOUNT_VERIFICATION', '');
  vi.stubEnv('PAYSTACK_SECRET_KEY', 'sk_test_fixture');
  expect((await recordRefundIdentification(payload)).status).toBe(200);
  expect(execute).not.toHaveBeenCalled();
});
it('retains pending callbacks for retry on a database error without storing identity details', async () => {
  vi.stubEnv('REFUND_ACCOUNT_VERIFICATION', 'test');
  vi.stubEnv('PAYSTACK_SECRET_KEY', 'sk_test_fixture');
  execute.mockRejectedValueOnce(new Error('unavailable'));
  expect((await recordRefundIdentification(payload)).status).toBe(503);
  expect(JSON.stringify(execute.mock.calls)).not.toContain('123*****901');
  expect(JSON.stringify(execute.mock.calls)).not.toContain('123****789');
});

it('refuses a live verification flag on a staging runtime', async () => {
  vi.stubEnv('REFUND_ACCOUNT_VERIFICATION', 'live');
  vi.stubEnv('PAYSTACK_SECRET_KEY', 'sk_test_fixture');
  expect((await recordRefundIdentification(payload)).status).toBe(503);
  expect(execute).not.toHaveBeenCalled();
});
