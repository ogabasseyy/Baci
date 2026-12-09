import { blockIfOpenOxygenOrderConflict } from './checkout-oxygen-conflict';
import { resolvePaymentMethodAndGuardOxygen } from './resolve-payment-method-and-guard-oxygen';

jest.mock('./checkout-oxygen-conflict', () => ({
  blockIfOpenOxygenOrderConflict: jest.fn(),
}));

const mockBlockIfOpenOxygenOrderConflict =
  blockIfOpenOxygenOrderConflict as jest.MockedFunction<
    typeof blockIfOpenOxygenOrderConflict
  >;

describe('resolvePaymentMethodAndGuardOxygen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockBlockIfOpenOxygenOrderConflict.mockResolvedValue(false);
  });

  it('rewrites voucher-only checkouts to card without calling the Oxygen guard', async () => {
    const result = await resolvePaymentMethodAndGuardOxygen({
      expectedUserId: 'user-1',
      isVoucherOnlyCart: true,
      merchantId: 'merchant-1',
      selectedPayment: 'oxygen',
      snapshotTotal: 0,
    });

    expect(result).toEqual({
      isBNPL: false,
      isZeroBalanceOrder: true,
      paymentMethodForOrder: 'card',
    });
    expect(mockBlockIfOpenOxygenOrderConflict).not.toHaveBeenCalled();
  });

  it('rewrites zero-balance Oxygen or BNPL orders covered by wallet/savings to card', async () => {
    const result = await resolvePaymentMethodAndGuardOxygen({
      expectedUserId: 'user-1',
      isVoucherOnlyCart: false,
      liveWalletSelection: { amount: 30000 },
      liveSavingsSelection: { amount: 25000 },
      merchantId: 'merchant-1',
      selectedPayment: 'credpal',
      snapshotTotal: 50000,
    });

    expect(result).toEqual({
      isBNPL: true,
      isZeroBalanceOrder: true,
      paymentMethodForOrder: 'card',
    });
    expect(mockBlockIfOpenOxygenOrderConflict).not.toHaveBeenCalled();
  });

  it('preserves positive-balance BNPL selection and flags isBNPL without Oxygen check', async () => {
    const result = await resolvePaymentMethodAndGuardOxygen({
      isVoucherOnlyCart: false,
      liveWalletSelection: { amount: 10000 },
      merchantId: 'merchant-1',
      selectedPayment: 'credit_direct',
      snapshotTotal: 50000,
    });

    expect(result).toEqual({
      isBNPL: true,
      isZeroBalanceOrder: false,
      paymentMethodForOrder: 'credit_direct',
    });
    expect(mockBlockIfOpenOxygenOrderConflict).not.toHaveBeenCalled();
  });

  it('guards positive-balance Oxygen orders and blocks when an open order conflict exists', async () => {
    mockBlockIfOpenOxygenOrderConflict.mockResolvedValueOnce(true);

    const blocked = await resolvePaymentMethodAndGuardOxygen({
      expectedUserId: 'user-1',
      isVoucherOnlyCart: false,
      merchantId: 'merchant-1',
      selectedPayment: 'oxygen',
      snapshotTotal: 75000,
    });

    expect(blocked).toBeNull();
    expect(mockBlockIfOpenOxygenOrderConflict).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
      expectedUserId: 'user-1',
    });
  });

  it('allows positive-balance Oxygen orders when no open order conflict exists', async () => {
    const result = await resolvePaymentMethodAndGuardOxygen({
      expectedUserId: 'user-2',
      isVoucherOnlyCart: false,
      liveWalletSelection: { amount: 5000 },
      merchantId: 'merchant-2',
      selectedPayment: 'oxygen',
      snapshotTotal: 75000,
    });

    expect(result).toEqual({
      isBNPL: false,
      isZeroBalanceOrder: false,
      paymentMethodForOrder: 'oxygen',
    });
    expect(mockBlockIfOpenOxygenOrderConflict).toHaveBeenCalledWith({
      merchantId: 'merchant-2',
      expectedUserId: 'user-2',
    });
  });

  it('forwards the cross-platform prompt handler when provided', async () => {
    const promptOpenOxygenChoice = jest.fn(async () => 'keep' as const);

    await resolvePaymentMethodAndGuardOxygen({
      expectedUserId: 'user-3',
      isVoucherOnlyCart: false,
      merchantId: 'merchant-3',
      promptOpenOxygenChoice,
      selectedPayment: 'oxygen',
      snapshotTotal: 75000,
    });

    expect(mockBlockIfOpenOxygenOrderConflict).toHaveBeenCalledWith({
      merchantId: 'merchant-3',
      expectedUserId: 'user-3',
      promptChoice: promptOpenOxygenChoice,
    });
  });
});
