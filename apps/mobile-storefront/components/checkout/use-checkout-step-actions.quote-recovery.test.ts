import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { renderHook } from '@testing-library/react-native';
import { useCheckoutStepActions } from './use-checkout-step-actions';

const mockCheckoutSubmit = jest.fn();
const mockUseCheckoutSubmit = jest.fn();

jest.mock('./use-checkout-submit', () => ({
  useCheckoutSubmit: (params: unknown) => {
    mockUseCheckoutSubmit(params);
    return mockCheckoutSubmit;
  },
}));
jest.mock('@/services/analytics', () => ({
  trackCheckoutPaymentMethodSelected: jest.fn(),
  trackCheckoutStep: jest.fn(),
}));
jest.mock('@/services/tiktok-checkout-route-tracking', () => ({
  trackCheckoutRoutePaymentInfo: jest.fn(),
}));

type Params = Parameters<typeof useCheckoutStepActions>[0];

function createQuoteRecoveryParams(overrides: Partial<Params> = {}): Params {
  return {
    clearCart: jest.fn(),
    currentShippingQuoteContextKey: 'Lagos|Ikeja|1|addr-1',
    deliveryMethod: 'door' as const,
    handleSubmit: jest.fn(() => jest.fn()),
    invalidateShippingQuote: jest.fn(),
    isOrderInFlight: { current: false },
    merchantPickupLocation: undefined,
    resetPaymentSelection: jest.fn(),
    resolvedShippingQuoteContextKey: 'Lagos|Ikeja|1|addr-1',
    selectedPayment: 'paystack',
    setIsContactCollapsed: jest.fn(),
    setIsDeliveryCollapsed: jest.fn(),
    setStep: jest.fn(),
    setValue: jest.fn(),
    step: 'review' as const,
    requiresShippingQuote: true,
    selectedQuote: undefined,
    ...overrides,
  } as unknown as Params;
}

beforeEach(() => {
  mockCheckoutSubmit.mockClear();
  mockUseCheckoutSubmit.mockClear();
});

describe('useCheckoutStepActions — quote recovery', () => {
  it('returns to expanded delivery details when a quote is rejected', () => {
    const setStep = jest.fn();
    const setIsDeliveryCollapsed = jest.fn();
    const invalidateShippingQuote = jest.fn();
    renderHook(() =>
      useCheckoutStepActions(
        createQuoteRecoveryParams({
          deliveryMethod: 'pickup_station',
          invalidateShippingQuote,
          requiresShippingQuote: false,
          setIsDeliveryCollapsed,
          setStep,
          step: 'address',
        })
      )
    );

    const submitOptions = mockUseCheckoutSubmit.mock.calls.at(-1)?.[0] as {
      onShippingQuoteRejected: () => void;
    };
    submitOptions.onShippingQuoteRejected();

    expect(setIsDeliveryCollapsed).toHaveBeenCalledWith(false);
    expect(setStep).toHaveBeenCalledWith('address');
    expect(invalidateShippingQuote).toHaveBeenCalledTimes(1);
  });

  it('stops auto-requoting on repeated consecutive rejections for the same quote context and resets when context changes', () => {
    const setStep = jest.fn();
    const setIsDeliveryCollapsed = jest.fn();
    const invalidateShippingQuote = jest.fn();
    const baseParams = createQuoteRecoveryParams({
      invalidateShippingQuote,
      setIsDeliveryCollapsed,
      setStep,
    });

    const { rerender } = renderHook(
      (props: Params) => useCheckoutStepActions(props),
      { initialProps: baseParams }
    );

    const firstOptions = mockUseCheckoutSubmit.mock.calls.at(-1)?.[0] as {
      onShippingQuoteRejected: () => boolean | undefined;
    };
    expect(firstOptions.onShippingQuoteRejected()).toBe(true);
    expect(invalidateShippingQuote).toHaveBeenCalledTimes(1);
    expect(setStep).toHaveBeenCalledTimes(1);

    // Second consecutive rejection on the exact same context must break the loop.
    expect(firstOptions.onShippingQuoteRejected()).toBe(false);
    expect(invalidateShippingQuote).toHaveBeenCalledTimes(1);
    expect(setStep).toHaveBeenCalledTimes(1);

    // Updating address/context resets the loop guard.
    rerender({
      ...baseParams,
      currentShippingQuoteContextKey: 'Lagos|Lekki|1|addr-2',
    });
    const updatedOptions = mockUseCheckoutSubmit.mock.calls.at(-1)?.[0] as {
      onShippingQuoteRejected: () => boolean | undefined;
    };
    expect(updatedOptions.onShippingQuoteRejected()).toBe(true);
    expect(invalidateShippingQuote).toHaveBeenCalledTimes(2);
    expect(setStep).toHaveBeenCalledTimes(2);
  });

  it('keeps the guard active across the auto-requote refresh but resets on order acceptance, independent quote refresh, and unmount', () => {
    const baseParams = createQuoteRecoveryParams();
    const { rerender, unmount } = renderHook(
      (props: Params) => useCheckoutStepActions(props),
      { initialProps: baseParams }
    );

    const latestSubmitOptions = () =>
      mockUseCheckoutSubmit.mock.calls.at(-1)?.[0] as {
        onShippingQuoteAccepted: () => void;
        onShippingQuoteRejected: () => boolean | undefined;
      };

    // Rejection #1 starts auto-requote cycle.
    expect(latestSubmitOptions().onShippingQuoteRejected()).toBe(true);

    // Auto-requote clears resolved key and resolves back to the same context:
    // guard must stay at count=1 so rejection #2 stops the loop.
    rerender({ ...baseParams, resolvedShippingQuoteContextKey: '' });
    rerender({
      ...baseParams,
      resolvedShippingQuoteContextKey: 'Lagos|Ikeja|1|addr-1',
    });
    expect(latestSubmitOptions().onShippingQuoteRejected()).toBe(false);

    // Independent quote refresh on the same context (outside auto-requote)
    // resets the guard cleanly.
    rerender({ ...baseParams, resolvedShippingQuoteContextKey: '' });
    rerender({
      ...baseParams,
      resolvedShippingQuoteContextKey: 'Lagos|Ikeja|1|addr-1',
    });
    expect(latestSubmitOptions().onShippingQuoteRejected()).toBe(true);

    // Order acceptance also resets the guard so a later checkout gets a fresh retry.
    latestSubmitOptions().onShippingQuoteAccepted();
    expect(latestSubmitOptions().onShippingQuoteRejected()).toBe(true);

    unmount();
  });
});
