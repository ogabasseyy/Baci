import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { renderHook } from '@testing-library/react-native';
import type { PaymentSettings } from '@/hooks/useMerchantPaymentSettings';
import { useOrderResumeWalletPolicy } from './use-order-resume-wallet-policy';

const mockUsePiggyvestCapabilityNow = jest.fn<() => boolean | null>();
const mockUsePiggyvestPossible = jest.fn<() => boolean>();
const mockReadPiggyvestCapabilityNow = jest.fn<() => boolean | null>();
const mockGetWalletVerdict =
  jest.fn<
    () => { walletIsStoreCredit: boolean; walletPrimaryUnknown: boolean }
  >();

let mockWalletData: {
  wallet?: {
    balance?: number;
    owner_unresolved?: boolean;
    piggyvest_primary_active?: boolean;
  };
} | null = null;

jest.mock('@/stores/auth-store', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) =>
    selector({
      user: { id: 'user-1' },
      customer: { id: 'cust-1' },
      merchantId: 'merchant-1',
    }),
}));

jest.mock('@/hooks/use-piggyvest-capability-now', () => ({
  usePiggyvestCapabilityNow: () => mockUsePiggyvestCapabilityNow(),
}));

jest.mock('@/hooks/use-piggyvest-possible', () => ({
  usePiggyvestPossible: () => mockUsePiggyvestPossible(),
}));

jest.mock('@/lib/read-piggyvest-capability-now', () => ({
  readPiggyvestCapabilityNow: () => mockReadPiggyvestCapabilityNow(),
}));

jest.mock('@/hooks/use-wallet', () => ({
  useWallet: () => ({
    data: mockWalletData,
    isRefetching: false,
    isError: false,
    getWalletVerdict: () => mockGetWalletVerdict(),
  }),
}));

const autoDebitSettings = {
  paystack_enabled: true,
  wallet_paystack_dva_enabled: true,
  wallet_order_auto_debit_enabled: true,
} as unknown as PaymentSettings;

describe('useOrderResumeWalletPolicy', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockWalletData = { wallet: { balance: 0 } };
    mockUsePiggyvestPossible.mockReturnValue(false);
    mockUsePiggyvestCapabilityNow.mockReturnValue(false);
    mockReadPiggyvestCapabilityNow.mockReturnValue(false);
    mockGetWalletVerdict.mockReturnValue({
      walletIsStoreCredit: false,
      walletPrimaryUnknown: false,
    });
  });

  it('allows wallet-funded transfer when auto-debit is enabled and PiggyVest is ruled out', () => {
    const { result } = renderHook(() =>
      useOrderResumeWalletPolicy(autoDebitSettings, 'merchant-1')
    );

    expect(
      result.current({
        customerPhone: '+2347054591055',
        payableAmount: 50000,
      })
    ).toEqual({ held: false });
  });

  it('holds wallet-funded transfer with piggyvest fallback when PiggyVest capability is active', () => {
    mockUsePiggyvestPossible.mockReturnValue(true);
    mockUsePiggyvestCapabilityNow.mockReturnValue(true);
    mockReadPiggyvestCapabilityNow.mockReturnValue(true);
    mockGetWalletVerdict.mockReturnValue({
      walletIsStoreCredit: true,
      walletPrimaryUnknown: false,
    });

    const { result } = renderHook(() =>
      useOrderResumeWalletPolicy(autoDebitSettings, 'merchant-1')
    );

    expect(
      result.current({
        customerPhone: '+2347054591055',
        payableAmount: 50000,
      })
    ).toEqual({
      held: true,
      walletTransferFallback: 'piggyvest',
    });
  });

  it('holds wallet-funded transfer with unconfirmed fallback when PiggyVest capability is unknown', () => {
    mockUsePiggyvestPossible.mockReturnValue(true);
    mockUsePiggyvestCapabilityNow.mockReturnValue(null);
    mockReadPiggyvestCapabilityNow.mockReturnValue(null);
    mockGetWalletVerdict.mockReturnValue({
      walletIsStoreCredit: false,
      walletPrimaryUnknown: true,
    });

    const { result } = renderHook(() =>
      useOrderResumeWalletPolicy(autoDebitSettings, 'merchant-1')
    );

    expect(
      result.current({
        customerPhone: '+2347054591055',
        payableAmount: 50000,
      })
    ).toEqual({
      held: true,
      walletTransferFallback: 'unconfirmed',
    });
  });

  it('holds without fallback notice when wallet balance already covers the payable amount', () => {
    mockWalletData = { wallet: { balance: 100000 } };

    const { result } = renderHook(() =>
      useOrderResumeWalletPolicy(autoDebitSettings, 'merchant-1')
    );

    expect(
      result.current({
        customerPhone: '+2347054591055',
        payableAmount: 50000,
      })
    ).toEqual({ held: true });
  });
});
