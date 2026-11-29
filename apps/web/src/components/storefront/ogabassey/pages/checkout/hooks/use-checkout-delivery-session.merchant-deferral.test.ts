import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutShippingQuotesOptions } from './checkout-shipping-quotes-options';
import { useCheckoutDeliverySession } from './use-checkout-delivery-session';

function makeOptions(
  overrides: Partial<CheckoutShippingQuotesOptions> & {
    merchantSlug?: string;
  } = {}
) {
  const setCheckoutField = overrides.setCheckoutField ?? vi.fn();
  const base: CheckoutShippingQuotesOptions = {
    isHydrated: true,
    merchantId: overrides.merchantSlug ? 'merchant-1' : undefined,
    merchantCountry: 'NG',
    checkoutCart: [{ name: 'Phone', price: 1000, quantity: 1 }],
    checkoutCartCatalogSubtotal: 1000,
    quoteItemsFingerprint: 'phone:1:1000',
    deliveryCoordinates: null,
    persistedSelectedQuoteId: '',
    persistedSelectedProviderRateId: '',
    currentStep: 'delivery',
    setCurrentStep: vi.fn(),
    setCheckoutField,
    setCheckoutFields: vi.fn(),
    setDeliveryMethod: vi.fn(),
    deliveryMethod: 'pickup',
    newAddressStreet: '1 Airport Road, Ikeja, Lagos',
    newAddressState: 'Lagos',
    newAddressCity: 'Ikeja',
    customerPhone: '08012345678',
    firstName: 'Ada',
    lastName: 'Eze',
    customerEmail: 'ada@example.com',
    isNewAddressMode: true,
    addresses: [],
    selectedAddressId: 0,
    ...overrides,
  };

  return {
    ...base,
    airportType: 'delivery' as const,
    airportRequiresQuote: false,
    completedSteps: { contact: true, delivery: false },
    merchantSlug: overrides.merchantSlug,
    inferredLocation: {
      clearInferredLocationDebounce: vi.fn(),
      scheduleInferredLocationUpdate: vi.fn(),
    },
    setCheckoutField,
  };
}

describe('useCheckoutDeliverySession merchant resolution deferral', () => {
  const mockFetch = vi.fn<typeof fetch>();

  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockImplementation((input) =>
      Promise.resolve(
        String(input).includes('/api/shipping/locations')
          ? Response.json({ states: ['Lagos'] })
          : Response.json({ quotes: { all: [], featured: [] } })
      )
    );
    vi.stubGlobal('fetch', mockFetch);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('preserves persisted pickup until merchant resolution completes and keeps Ogabassey pickup intact', async () => {
    const initial = makeOptions({
      deliveryMethod: 'pickup',
      merchantSlug: undefined,
    });
    const { result, rerender } = renderHook(
      (props) => useCheckoutDeliverySession(props),
      { initialProps: initial }
    );

    expect(initial.setCheckoutField).not.toHaveBeenCalled();
    expect(result.current.method.eligible).toBe('pickup');
    expect(result.current.validation.isValid).toBe(false);

    rerender(
      makeOptions({
        deliveryMethod: 'pickup',
        merchantSlug: 'ogabassey',
        setCheckoutField: initial.setCheckoutField,
      })
    );

    expect(initial.setCheckoutField).not.toHaveBeenCalledWith(
      'deliveryMethod',
      'door'
    );
    await waitFor(() => expect(result.current.validation.isValid).toBe(true));
  });

  it('resets persisted pickup to door once a non-Ogabassey merchant resolves', () => {
    const initial = makeOptions({
      deliveryMethod: 'pickup',
      merchantSlug: undefined,
    });
    const { rerender } = renderHook(
      (props) => useCheckoutDeliverySession(props),
      { initialProps: initial }
    );

    expect(initial.setCheckoutField).not.toHaveBeenCalled();

    rerender(
      makeOptions({
        deliveryMethod: 'pickup',
        merchantSlug: 'home-makeover',
        setCheckoutField: initial.setCheckoutField,
      })
    );

    expect(initial.setCheckoutField).toHaveBeenCalledWith(
      'deliveryMethod',
      'door'
    );
  });
});
