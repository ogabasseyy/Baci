import { afterEach, expect, it, vi } from 'vitest';
import {
  parseIdentification,
  refundConfig,
  startVerification,
} from './refund-account';

vi.mock('server-only', () => ({}));
const input = {
  account: '1234567789',
  bank: '007',
  bvn: '12345678901',
  first: 'Ada',
  last: 'Johnson',
  consent: true as const,
};
const identity = {
  providerId: 'provider',
  contactEmail: 'ada@example.test',
  name: 'Ada Johnson',
  email: 'ada@example.test',
  phone: '08000000000',
  customerId: 'customer',
  userId: 'user',
  merchantId: 'merchant',
  emailVerified: true as const,
};
const config = {
  key: 'sk_test_fixture',
  secret: 'a'.repeat(32),
  scope: {
    merchantId: 'merchant',
    customerId: 'customer',
    userId: 'user',
    integrationId: 'integration',
    environment: 'staging' as const,
    businessId: 'shop',
  },
};
afterEach(() => vi.unstubAllGlobals());
it('defaults off and blocks production key use in staging', () => {
  expect(refundConfig('staging', {})).toBeNull();
  expect(
    refundConfig('staging', {
      PAYSTACK_SECRET_KEY: 'sk_live_mock',
      REFUND_ACCOUNT_VERIFICATION: 'live',
    })
  ).toBeNull();
});
it('blocks provider access on a fingerprint mismatch', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  expect(
    await startVerification(config, identity, input, async () => ({
      state: 'review',
    }))
  ).toEqual({ state: 'review' });
  expect(fetch).not.toHaveBeenCalled();
});
it('binds the provider customer before dispatch and leaves the result pending', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        status: true,
        data: { customer_code: 'CUS_abc', email: identity.email },
      })
    )
    .mockResolvedValueOnce(Response.json({ status: true }));
  vi.stubGlobal('fetch', fetch);
  const store = vi
    .fn()
    .mockResolvedValueOnce({ state: 'claimed' })
    .mockResolvedValueOnce({ state: 'bound' });
  expect(await startVerification(config, identity, input, store)).toEqual({
    state: 'pending',
    tail: '789',
  });
  expect(store.mock.invocationCallOrder[1]).toBeLessThan(
    fetch.mock.invocationCallOrder[1]
  );
  for (const sensitive of [input.account, input.bvn, identity.email])
    expect(JSON.stringify(store.mock.calls)).not.toContain(sensitive);
  const claim = store.mock.calls[0][0];
  const event = parseIdentification(
    {
      event: 'customeridentification.success',
      data: {
        customer_code: 'CUS_abc',
        identification: {
          type: 'bank_account',
          country: 'NG',
          account_number: '123****789',
          bvn: '123*****901',
          bank_code: '007',
        },
      },
    },
    config.secret
  );
  expect(event).toEqual({
    customer: 'CUS_abc',
    state: 'verified',
    match: claim.match,
  });
  expect(
    parseIdentification(
      {
        event: 'customeridentification.success',
        data: { customer_code: 'CUS_abc' },
      },
      config.secret
    )
  ).toBeNull();
});
