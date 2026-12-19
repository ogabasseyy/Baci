import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import type { CartItem } from '@/stores/cart-store';
import { useCheckoutPaymentController } from './use-checkout-payment-controller';

const mockPicked = jest.fn();
jest.mock('@/services/analytics', () => ({
  trackCheckoutPaymentMethodSelected: (method: string) => mockPicked(method),
}));
const mockCalculateCommerce = jest.fn();
const mockGetRedvaultPaymentAvailability =
  jest.fn<
    (...args: unknown[]) => Promise<{ available: boolean; reason: string }>
  >();
let mockOxygen: { visible: boolean; disabledReason?: string };
jest.mock('./use-oxygen-checkout-availability', () => ({
  useOxygenCheckoutAvailability: () => mockOxygen,
}));
const mockSetSavingsSelection = jest.fn();
const mockGetLiveSavingsSelection = jest.fn<() => unknown>(() => undefined);
let mockCheckoutSavingsBalance = 0;
let mockSavingsSelection: unknown;
let mockEnabledPaymentMethods = ['paystack', 'bank_transfer'];

jest.mock('@/hooks/use-checkout-savings', () => ({
  useCheckoutSavings: () => ({
    checkoutSavingsBalance: mockCheckoutSavingsBalance,
    getLiveSavingsSelection: () => mockGetLiveSavingsSelection(),
    savingsSelection: mockSavingsSelection,
    setSavingsSelection: mockSetSavingsSelection,
  }),
}));

jest.mock('@/hooks/use-wallet', () => ({
  useWallet: () => ({ data: undefined }),
}));

jest.mock('@/hooks/useMerchantPaymentSettings', () => ({
  getEnabledPaymentMethods: () => mockEnabledPaymentMethods,
  getMerchantTaxRate: () => 0,
  useMerchantPaymentSettings: () => ({
    data: {
      paystack_enabled: true,
      wallet_order_auto_debit_enabled: false,
      wallet_paystack_dva_enabled: false,
    },
  }),
}));

jest.mock('@/lib/commerce-brain', () => ({
  calculateCommerce: (...args: unknown[]) => mockCalculateCommerce(...args),
}));

jest.mock('@/services/redvault', () => ({
  getRedvaultPaymentAvailability: (...args: unknown[]) =>
    mockGetRedvaultPaymentAvailability(...args),
}));

const items: CartItem[] = [
  {
    id: 'line-1',
    name: 'iPhone 13',
    price: 500_000,
    product_id: 'product-1',
    quantity: 1,
    slug: 'iphone-13',
  },
];

const checkoutParams = {
  assuranceFee: 0,
  deliveryFee: 5_000,
  isAuthenticated: false,
  items,
  merchantId: 'merchant-1',
  merchantSlug: 'ogabassey',
  step: 'payment' as const,
  subtotal: 500_000,
};

describe('useCheckoutPaymentController selection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockOxygen = { visible: false };
    mockCheckoutSavingsBalance = 0;
    mockSavingsSelection = undefined;
    mockGetLiveSavingsSelection.mockReset();
    mockGetLiveSavingsSelection.mockReturnValue(undefined);
    mockEnabledPaymentMethods = ['paystack', 'bank_transfer'];
    mockCalculateCommerce.mockImplementation(() =>
      Promise.reject(new Error('offline'))
    );
    mockGetRedvaultPaymentAvailability.mockReturnValue(
      new Promise<{ available: boolean; reason: string }>(() => undefined)
    );
  });

  it('starts unselected and only selects an instrument after an intent opens', () => {
    const { result } = renderHook(() =>
      useCheckoutPaymentController(checkoutParams)
    );

    expect(result.current.paymentTab).toBeNull();
    expect(result.current.selectedPayment).toBeNull();

    act(() => result.current.handleSelectPaymentTab('full'));
    expect(result.current.paymentTab).toBe('full');
    expect(result.current.selectedPayment).toBeNull();

    act(() => result.current.setSelectedPayment('paystack'));
    expect(result.current.selectedPayment).toBe('paystack');
    expect(mockPicked).toHaveBeenCalledWith('paystack');
    expect(result.current.paymentTab).toBe('full');

    act(() => result.current.resetPaymentSelection());
    expect(result.current.paymentTab).toBeNull();
    expect(result.current.selectedPayment).toBeNull();
  });

  it('clears a selected Oxygen method when staging availability is lost', () => {
    mockOxygen = { visible: true };
    const { result, rerender } = renderHook(
      ({ subtotal }: { subtotal: number }) =>
        useCheckoutPaymentController({
          ...checkoutParams,
          isAuthenticated: true,
          subtotal,
        }),
      { initialProps: { subtotal: 500_000 } }
    );
    act(() => result.current.setSelectedPayment('oxygen'));
    expect(result.current.selectedPayment).toBe('oxygen');
    mockOxygen = { visible: true, disabledReason: 'Oxygen unavailable' };
    rerender({ subtotal: 500_001 });
    expect(result.current.availablePaymentMethods).toContain('oxygen');
    expect(result.current.selectedPayment).toBeNull();
  });

  it('selects REDVAULT only after the server availability result succeeds', async () => {
    mockGetRedvaultPaymentAvailability.mockResolvedValue({
      available: true,
      reason: 'staging_test_mode',
    });
    const { result } = renderHook(() =>
      useCheckoutPaymentController(checkoutParams)
    );

    await act(async () => undefined);
    expect(result.current.redvaultAvailable).toBe(true);
    act(() => result.current.setSelectedPayment('uba_redvault'));
    expect(result.current.selectedPayment).toBe('uba_redvault');
    expect(result.current.paymentTab).toBe('full');
  });

  it('hides stale availability immediately when the merchant changes', async () => {
    mockGetRedvaultPaymentAvailability.mockResolvedValueOnce({
      available: true,
      reason: 'private_live_pilot',
    });
    const { result, rerender } = renderHook(
      ({ merchantId }: { merchantId: string }) =>
        useCheckoutPaymentController({
          ...checkoutParams,
          deliveryFee: 0,
          merchantId,
        }),
      { initialProps: { merchantId: 'merchant-1' } }
    );
    await act(async () => undefined);
    expect(result.current.redvaultAvailable).toBe(true);
    act(() => result.current.setSelectedPayment('uba_redvault'));
    expect(result.current.availablePaymentMethods).toContain('uba_redvault');
    rerender({ merchantId: 'merchant-2' });
    expect(result.current.redvaultAvailable).toBe(false);
    expect(result.current.selectedPayment).toBeNull();
  });

  it('hides stale availability immediately when the authenticated customer changes', async () => {
    mockGetRedvaultPaymentAvailability.mockResolvedValueOnce({
      available: true,
      reason: 'private_live_pilot',
    });
    const { result, rerender } = renderHook(
      ({ customerId }: { customerId: string }) =>
        useCheckoutPaymentController({
          ...checkoutParams,
          deliveryFee: 0,
          isAuthenticated: true,
          customerId,
        }),
      { initialProps: { customerId: 'customer-a' } }
    );
    await act(async () => undefined);
    expect(result.current.redvaultAvailable).toBe(true);

    rerender({ customerId: 'customer-b' });
    expect(result.current.redvaultAvailable).toBe(false);
    expect(mockGetRedvaultPaymentAvailability).toHaveBeenLastCalledWith(
      'merchant-1',
      'product-1'
    );
  });

  it('refetches availability when the auth user changes without a customer row', async () => {
    mockGetRedvaultPaymentAvailability.mockResolvedValueOnce({
      available: true,
      reason: 'private_live_pilot',
    });
    const { result, rerender } = renderHook(
      ({ userId }: { userId: string }) =>
        useCheckoutPaymentController({
          ...checkoutParams,
          deliveryFee: 0,
          isAuthenticated: true,
          userId,
        }),
      { initialProps: { userId: 'user-a' } }
    );
    await act(async () => undefined);
    expect(result.current.redvaultAvailable).toBe(true);

    rerender({ userId: 'user-b' });
    expect(result.current.redvaultAvailable).toBe(false);
    expect(mockGetRedvaultPaymentAvailability).toHaveBeenLastCalledWith(
      'merchant-1',
      'product-1'
    );
  });

  it('fails closed when availability rejects', async () => {
    mockGetRedvaultPaymentAvailability.mockRejectedValueOnce(
      new Error('offline')
    );
    const { result } = renderHook(() =>
      useCheckoutPaymentController({
        assuranceFee: 0,
        deliveryFee: 0,
        isAuthenticated: false,
        items,
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        step: 'payment',
        subtotal: 500000,
      })
    );
    await act(async () => undefined);
    expect(result.current.redvaultAvailable).toBe(false);
  });

  it('clears a selected instrument when it is no longer available', () => {
    const { result, rerender } = renderHook(() =>
      useCheckoutPaymentController({
        assuranceFee: 0,
        deliveryFee: 5_000,
        isAuthenticated: false,
        items,
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        step: 'payment',
        subtotal: 500_000,
      })
    );
    act(() => result.current.setSelectedPayment('paystack'));

    mockEnabledPaymentMethods = [];
    rerender({});

    expect(result.current.selectedPayment).toBeNull();
  });

  it('preserves store credits when the customer chooses Oxygen', () => {
    mockOxygen = { visible: true };
    const { result } = renderHook(() =>
      useCheckoutPaymentController(checkoutParams)
    );
    act(() => {
      result.current.setSelectedPayment('paystack');
      result.current.setWalletSelection({ amount: 1000, use: true });
    });
    act(() => result.current.handleSelectPaymentTab('installments'));
    expect(result.current.walletSelection?.use).toBe(true);
    act(() => result.current.setSelectedPayment('oxygen'));
    expect(result.current.selectedPayment).toBe('oxygen');
    expect(result.current.walletSelection).toEqual({ amount: 1000, use: true });
    expect(mockSetSavingsSelection).not.toHaveBeenCalledWith(undefined);
  });

  it('collapses an intent when none of its instruments remain available', () => {
    mockEnabledPaymentMethods = ['klump'];
    const { result, rerender } = renderHook(() =>
      useCheckoutPaymentController({
        assuranceFee: 0,
        deliveryFee: 5_000,
        isAuthenticated: false,
        items,
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        step: 'payment',
        subtotal: 500_000,
      })
    );
    act(() => result.current.handleSelectPaymentTab('installments'));
    expect(result.current.paymentTab).toBe('installments');

    mockEnabledPaymentMethods = [];
    rerender({});

    expect(result.current.paymentTab).toBeNull();
  });

  it('ignores live savings in displayTotal and Klump gate when appliedDiscountCode is set', () => {
    mockEnabledPaymentMethods = ['klump'];
    mockCheckoutSavingsBalance = 15_000;
    mockSavingsSelection = {
      amount: 15_000,
      goalId: 'goal-1',
      use: true,
    };
    mockGetLiveSavingsSelection.mockReturnValue({
      amount: 15_000,
      goalId: 'goal-1',
      use: true,
    });
    const { result } = renderHook(() =>
      useCheckoutPaymentController({
        appliedDiscountCode: 'SAVE10',
        assuranceFee: 0,
        deliveryFee: 0,
        isAuthenticated: true,
        items: [{ ...items[0], price: 15_000 }],
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        step: 'review',
        subtotal: 15_000,
      })
    );

    act(() => {
      result.current.setSelectedPayment('klump');
    });

    expect(result.current.displayTotal).toBe(15_000);
    expect(result.current.hiddenPaymentMethods).toEqual([]);
  });
});
