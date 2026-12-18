import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openPetrockImeiWalletRefund } from './wallet-pay-petrock';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({
  failPetrockImei: vi.fn(),
  refund: vi.fn(),
  readRecoveryRuntime: vi.fn(),
}));
vi.mock('./wallet-pay-service', () => ({
  walletPayDelivery: () => ({ failPetrockImei: mocks.failPetrockImei }),
  refundWalletPayment: mocks.refund,
}));
vi.mock('./wallet-pay-runtime', () => ({
  readWalletPayRecoveryRuntime: mocks.readRecoveryRuntime,
}));

const runtime = { merchantId: 'm' };
const OP = '00000000-0000-4000-8000-0000000000a1';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.readRecoveryRuntime.mockReturnValue(runtime);
  mocks.refund.mockResolvedValue('sent');
});

describe('openPetrockImeiWalletRefund', () => {
  it('opens the refund under the caller lease, then sends it once', async () => {
    mocks.failPetrockImei.mockResolvedValue({
      status: 'refund_owed',
      operationId: OP,
    });
    await expect(
      openPetrockImeiWalletRefund({ lookupId: 'lookup', leaseToken: 'lease' })
    ).resolves.toBe('refund_owed');
    expect(mocks.failPetrockImei).toHaveBeenCalledWith('lookup', 'lease');
    expect(mocks.refund).toHaveBeenCalledTimes(1);
    expect(mocks.refund).toHaveBeenCalledWith({ runtime, paymentId: OP });
  });

  it('passes no lease as null (a lookup no poller holds)', async () => {
    mocks.failPetrockImei.mockResolvedValue({ status: 'none' });
    await openPetrockImeiWalletRefund({ lookupId: 'lookup' });
    expect(mocks.failPetrockImei).toHaveBeenCalledWith('lookup', null);
  });

  it('re-sends an already owed refund (the ledger sends it exactly once)', async () => {
    mocks.failPetrockImei.mockResolvedValue({
      status: 'duplicate',
      operationId: OP,
    });
    await expect(
      openPetrockImeiWalletRefund({ lookupId: 'lookup' })
    ).resolves.toBe('duplicate');
    expect(mocks.refund).toHaveBeenCalledWith({ runtime, paymentId: OP });
  });

  it.each([
    'none',
    'conflict',
    'not_found',
  ] as const)('sends nothing when the answer is %s', async (status) => {
    mocks.failPetrockImei.mockResolvedValue({ status });
    await expect(
      openPetrockImeiWalletRefund({ lookupId: 'lookup' })
    ).resolves.toBe(status);
    expect(mocks.refund).not.toHaveBeenCalled();
  });

  it('a failed send still answers owed: the drain retries the refund', async () => {
    mocks.failPetrockImei.mockResolvedValue({
      status: 'refund_owed',
      operationId: OP,
    });
    mocks.refund.mockRejectedValue(new Error('provider down'));
    await expect(
      openPetrockImeiWalletRefund({ lookupId: 'lookup' })
    ).resolves.toBe('refund_owed');
  });

  it('an unconfigured runtime raises, so nothing is saved as refunded', async () => {
    mocks.readRecoveryRuntime.mockImplementation(() => {
      throw new Error('missing');
    });
    await expect(
      openPetrockImeiWalletRefund({ lookupId: 'lookup' })
    ).rejects.toThrow();
    expect(mocks.failPetrockImei).not.toHaveBeenCalled();
  });
});
