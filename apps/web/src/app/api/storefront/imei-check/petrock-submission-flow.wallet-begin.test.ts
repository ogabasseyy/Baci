import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  finalize: vi.fn(),
  markUnknown: vi.fn(),
  recordSubmission: vi.fn(),
  redeem: vi.fn(),
}));

vi.mock('@/lib/imei-lookup-fulfillment', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/imei-lookup-fulfillment')
  >('@/lib/imei-lookup-fulfillment');
  return {
    ...actual,
    redeemImeiWalletAndBeginProviderSubmission: mocks.redeem,
  };
});

vi.mock('@/lib/imei-providers/petrock/petrock-lookup-state', () => ({
  finalizePetrockLookup: mocks.finalize,
  markPetrockSubmissionUnknown: mocks.markUnknown,
  recordPetrockSubmission: mocks.recordSubmission,
}));

import { submitPetrockLookup } from './petrock-submission-flow';

const binding = {
  costUsd: 0.019,
  deviceCategories: ['smartphone'] as const,
  orderFieldName: 'IMEI',
  productId: '1955',
  provider: 'petrock' as const,
};
const baseInput = {
  amount: 700,
  binding,
  checksIncluded: ['blacklistStatus'] as const,
  customerId: 'customer-1',
  deviceCategory: 'smartphone' as const,
  encryptionKey: Buffer.alloc(32, 7).toString('base64'),
  identifier: '490154203237518',
  lookupId: 'lookup-1',
  merchantId: 'merchant-1',
  origin: 'https://ogabassey.com',
  supabaseAdmin: {} as never,
  tierName: 'Blacklist Check',
};

describe('submitPetrockLookup: a check paid from the PiggyVest wallet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.redeem.mockResolvedValue(undefined);
    mocks.recordSubmission.mockResolvedValue(true);
    mocks.markUnknown.mockResolvedValue(true);
    mocks.finalize.mockResolvedValue(true);
  });

  it('a wallet-paid check records its submission with the given step, never a store-credit debit', async () => {
    const calls: string[] = [];
    const begin = vi.fn(async () => {
      calls.push('begin');
    });
    const provider = {
      submit: vi.fn(() => {
        calls.push('submit');
        return Promise.resolve({
          kind: 'pending' as const,
          providerOrderId: 'order-1',
          providerStatus: 'new',
        });
      }),
    };
    const response = await submitPetrockLookup({
      ...baseInput,
      begin,
      provider,
    });
    expect(response.status).toBe(202);
    expect(calls).toEqual(['begin', 'submit']);
    expect(mocks.redeem).not.toHaveBeenCalled();
    expect(begin).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 700,
        costUsd: 0.019,
        lookupId: 'lookup-1',
        referenceId: expect.any(String),
      })
    );
  });

  it('a refused wallet submission places no order', async () => {
    const provider = { submit: vi.fn() };
    await expect(
      submitPetrockLookup({
        ...baseInput,
        begin: vi.fn(async () => {
          throw new Error('imei_access_petrock_wallet_pay_not_delivering');
        }),
        provider,
      })
    ).rejects.toThrow();
    expect(provider.submit).not.toHaveBeenCalled();
    expect(mocks.redeem).not.toHaveBeenCalled();
  });
});
