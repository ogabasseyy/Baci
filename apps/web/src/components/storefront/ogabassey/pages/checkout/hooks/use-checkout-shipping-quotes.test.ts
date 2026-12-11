import { act, renderHook, waitFor } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutShippingQuotesOptions } from './checkout-shipping-quotes-options';
import { useCheckoutShippingQuotes } from './use-checkout-shipping-quotes';

function options(): CheckoutShippingQuotesOptions {
  return {
    isHydrated: true,
    merchantId: 'merchant-1',
    merchantCountry: 'NG',
    checkoutCart: [{ name: 'Phone', price: 1000, quantity: 1 }],
    checkoutCartCatalogSubtotal: 1000,
    quoteItemsFingerprint: 'phone:1:1000',
    deliveryCoordinates: null,
    persistedSelectedQuoteId: '',
    persistedSelectedProviderRateId: '',
    currentStep: 'delivery',
    setCurrentStep: vi.fn(),
    setCheckoutField: vi.fn(),
    setCheckoutFields: vi.fn(),
    setDeliveryMethod: vi.fn(),
    deliveryMethod: 'door',
    newAddressStreet: '1 Airport Road',
    newAddressState: 'Lagos',
    newAddressCity: 'Ikeja',
    customerPhone: '08012345678',
    firstName: 'Ada',
    lastName: 'Eze',
    customerEmail: 'ada@example.com',
    isNewAddressMode: true,
    addresses: [],
    selectedAddressId: 0,
  };
}
function response(id: string) {
  return Response.json({
    quotes: {
      all: [
        {
          id,
          carrierName: 'GIG Logistics',
          currency: 'NGN',
          displayName: 'Home Delivery',
          estimatedDays: 3,
          insuranceIncluded: true,
          pickupIncluded: true,
          price: 500,
          provider: 'GIGL',
          serviceTier: 'Standard',
        },
      ],
    },
  });
}
function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const mockFetch = vi.fn<typeof fetch>();

describe('useCheckoutShippingQuotes', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    vi.stubGlobal('fetch', mockFetch);
  });
  afterEach(() => vi.unstubAllGlobals());
  it.each([
    [true, 'method'],
    [false, 'method'],
    [true, 'restored address'],
    [false, 'restored address'],
  ] as const)('invalidates readiness before painting pickup in new-address mode %s after changing %s', async (isNewAddressMode, change) => {
    const pending = deferredResponse();
    mockFetch
      .mockResolvedValueOnce(response('door'))
      .mockReturnValueOnce(pending.promise);
    const input: CheckoutShippingQuotesOptions = {
      ...options(),
      deliveryMethod: change === 'method' ? 'door' : 'pickup',
      isNewAddressMode,
      selectedAddressId: 17,
      addresses: [
        {
          id: 17,
          label: 'Home',
          address: '12 Allen Avenue, Ikeja, Lagos',
          phone: '+2348000000000',
          isDefault: true,
        },
      ],
    };
    const committedReadiness: boolean[] = [];
    const { result, rerender } = renderHook(
      (props) => {
        const quotes = useCheckoutShippingQuotes(props);
        useLayoutEffect(() => {
          committedReadiness.push(quotes.hasResolvedQuotes);
        });
        return quotes;
      },
      { initialProps: input }
    );
    await waitFor(() => expect(result.current.hasResolvedQuotes).toBe(true));
    committedReadiness.length = 0;

    const restoredInput: CheckoutShippingQuotesOptions = {
      ...input,
      deliveryMethod: 'pickup',
      ...(change === 'restored address'
        ? {
            newAddressStreet: '8 Sample Road',
            currentStep: 'payment',
            addresses: input.addresses.map((address) => ({
              ...address,
              address: '8 Sample Road, Ikeja, Lagos',
            })),
          }
        : {}),
    };
    rerender(restoredInput);

    expect(committedReadiness[0]).toBe(false);
    expect(result.current.hasResolvedQuotes).toBe(false);
    expect(result.current.isLoadingQuotes).toBe(true);
    await act(async () => pending.resolve(response('pickup')));
    expect(result.current.hasResolvedQuotes).toBe(true);
    expect(result.current.isLoadingQuotes).toBe(false);

    mockFetch.mockResolvedValueOnce(response('pickup-station'));
    rerender({ ...restoredInput, deliveryMethod: 'pickup_station' });
    await waitFor(() => expect(result.current.hasResolvedQuotes).toBe(true));
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });
  it.each([
    ['pickup', 'pickup_station', true],
    ['pickup_station', 'pickup_station', false],
    ['door', 'door', false],
  ] as const)('uses %s saved-address delivery with the matching %s carrier preference', async (deliveryMethod, deliveryPreference, merchantRatesOnly) => {
    mockFetch.mockImplementation(async () => response('saved-address'));
    const input = options();
    input.isNewAddressMode = false;
    input.deliveryMethod = deliveryMethod;
    input.deliveryCoordinates = { latitude: 6.6, longitude: 3.3 };
    input.selectedAddressId = 17;
    input.addresses = [
      {
        id: 17,
        label: 'Home',
        address: '12 Allen Avenue, Ikeja, Lagos',
        phone: '+2348000000000',
        isDefault: true,
      },
    ];

    const { result } = renderHook(() => useCheckoutShippingQuotes(input));

    await waitFor(() =>
      expect(result.current.shippingQuotes[0]?.id).toBe('saved-address')
    );
    expect(JSON.parse(String(mockFetch.mock.calls[0][1]?.body))).toMatchObject({
      deliveryPreference,
      merchant_rates_only: merchantRatesOnly,
      receiver: { latitude: 6.6, longitude: 3.3 },
    });
  });

  it('enforces merchant rates for office pickup even if door preference is provided', async () => {
    mockFetch.mockImplementation(async () => response('office-pickup-door'));
    const input = options();
    input.deliveryMethod = 'pickup';
    input.deliveryCoordinates = { latitude: 6.6, longitude: 3.3 };

    const { result } = renderHook(() => useCheckoutShippingQuotes(input));

    await waitFor(() =>
      expect(result.current.shippingQuotes[0]?.id).toBe('office-pickup-door')
    );
    mockFetch.mockClear();
    mockFetch.mockImplementation(async () => response('office-pickup-forced'));

    act(() => {
      result.current.fetchShippingQuotes(
        '12 Allen Avenue',
        'Lagos',
        'Ikeja',
        '+2348000000000',
        'John',
        'Doe',
        'john@example.com',
        'door'
      );
    });

    await waitFor(() =>
      expect(result.current.shippingQuotes[0]?.id).toBe('office-pickup-forced')
    );
    expect(JSON.parse(String(mockFetch.mock.calls[0][1]?.body))).toMatchObject({
      deliveryPreference: 'door',
      merchant_rates_only: true,
      receiver: { latitude: 6.6, longitude: 3.3 },
    });
  });

  it('waits for hydration before requesting quotes', async () => {
    mockFetch.mockResolvedValue(response('ready'));
    const input = options();
    const { result, rerender } = renderHook(
      (props) => useCheckoutShippingQuotes(props),
      { initialProps: { ...input, isHydrated: false } }
    );
    expect(mockFetch).not.toHaveBeenCalled();
    rerender(input);
    await waitFor(() =>
      expect(result.current.shippingQuotes[0]?.id).toBe('ready')
    );
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it('invalidates resolved pickup readiness before painting a restored address', async () => {
    const pending = deferredResponse();
    const renamed = deferredResponse();
    mockFetch
      .mockResolvedValueOnce(response('pickup'))
      .mockReturnValueOnce(pending.promise)
      .mockReturnValueOnce(renamed.promise);
    const input = { ...options(), deliveryMethod: 'pickup' as const };
    const committedReadiness: boolean[] = [];
    const { result, rerender } = renderHook(
      (props) => {
        const quotes = useCheckoutShippingQuotes(props);
        useLayoutEffect(() => {
          committedReadiness.push(quotes.hasResolvedQuotes);
        });
        return quotes;
      },
      { initialProps: input }
    );
    await waitFor(() => expect(result.current.hasResolvedQuotes).toBe(true));
    committedReadiness.length = 0;

    rerender({ ...input, newAddressCity: 'Yaba' });

    expect(committedReadiness[0]).toBe(false);
    expect(result.current.hasResolvedQuotes).toBe(false);
    await act(async () => pending.resolve(response('new-pickup')));
    expect(result.current.hasResolvedQuotes).toBe(true);
    committedReadiness.length = 0;
    rerender({
      ...input,
      newAddressCity: 'Yaba',
      checkoutCart: [{ name: 'Renamed phone', price: 1000, quantity: 1 }],
    });
    expect(committedReadiness[0]).toBe(false);
    expect(mockFetch).toHaveBeenCalledTimes(3);
    await act(async () => renamed.resolve(response('renamed')));
    expect(result.current.hasResolvedQuotes).toBe(true);
  });
  it('ignores a late response after the delivery address changes', async () => {
    const old = deferredResponse();
    const next = deferredResponse();
    mockFetch
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(next.promise);
    const input = options();
    const { result, rerender } = renderHook(
      (props) => useCheckoutShippingQuotes(props),
      { initialProps: input }
    );
    const signal = mockFetch.mock.calls[0][1]?.signal;
    rerender({ ...input, newAddressStreet: '2 Airport Road' });
    expect(signal?.aborted).toBe(true);
    expect(input.setCheckoutField).toHaveBeenCalledWith('selectedQuoteId', '');
    await act(async () => next.resolve(response('new')));
    await act(async () => old.resolve(response('old')));
    expect(result.current.shippingQuotes.map((quote) => quote.id)).toEqual([
      'new',
    ]);
    expect(result.current.isLoadingQuotes).toBe(false);
  });
  it('switches quote preference and cancels the old door request for station pickup', async () => {
    const old = deferredResponse();
    const next = deferredResponse();
    mockFetch
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(next.promise);
    const input = options();
    const { rerender } = renderHook(
      (props) => useCheckoutShippingQuotes(props),
      { initialProps: input }
    );
    const signal = mockFetch.mock.calls[0][1]?.signal;
    rerender({ ...input, deliveryMethod: 'pickup_station' });
    expect(signal?.aborted).toBe(true);
    expect(JSON.parse(String(mockFetch.mock.calls[1][1]?.body))).toMatchObject({
      deliveryPreference: 'pickup_station',
    });
    await act(async () => {
      next.resolve(response('pickup'));
      old.resolve(response('old'));
    });
  });
  it('requotes when the catalog subtotal changes even if cart identity is unchanged', async () => {
    mockFetch.mockImplementation(async () => response('quote'));
    const input = options();
    const { result, rerender } = renderHook(
      (props) => useCheckoutShippingQuotes(props),
      { initialProps: input }
    );
    await waitFor(() => expect(result.current.isLoadingQuotes).toBe(false));
    rerender({ ...input, checkoutCartCatalogSubtotal: 1500 });
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String(mockFetch.mock.calls[1][1]?.body))).toMatchObject({
      cart_subtotal: 1500,
    });
  });
  it('invalidates pending requests and clears coordinates when address input is reset', async () => {
    const pending = deferredResponse();
    mockFetch.mockReturnValueOnce(pending.promise);
    const input = options();
    const { result } = renderHook(() => useCheckoutShippingQuotes(input));
    const signal = mockFetch.mock.calls[0][1]?.signal;
    act(() =>
      result.current.resetQuotesForAddressChange({
        preserveDeliveryMethod: true,
      })
    );
    expect(signal?.aborted).toBe(true);
    expect(input.setCheckoutFields).toHaveBeenCalledWith({
      deliveryCoordinates: null,
    });
    expect(input.setDeliveryMethod).not.toHaveBeenCalled();
    await act(async () => pending.resolve(response('stale')));
    expect(result.current.shippingQuotes).toEqual([]);
  });
  it('aborts and rejects late quote state writes after unmount', async () => {
    const pending = deferredResponse();
    mockFetch.mockReturnValueOnce(pending.promise);
    const input = options();
    const { unmount } = renderHook(() => useCheckoutShippingQuotes(input));
    const signal = mockFetch.mock.calls[0][1]?.signal;
    vi.mocked(input.setCheckoutField).mockClear();
    unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => pending.resolve(response('late')));
    expect(input.setCheckoutField).not.toHaveBeenCalled();
  });
  it('preserves delivery coordinates and re-fetches when quotes are invalidated for quote rejection', async () => {
    mockFetch
      .mockResolvedValueOnce(response('quote-1'))
      .mockResolvedValueOnce(response('quote-2'));
    const input = {
      ...options(),
      deliveryCoordinates: { latitude: 6.6, longitude: 3.3 },
    };
    const { result } = renderHook(() => useCheckoutShippingQuotes(input));
    await waitFor(() => expect(result.current.hasResolvedQuotes).toBe(true));

    act(() =>
      result.current.resetQuotesForAddressChange({
        preserveDeliveryMethod: true,
        preserveDeliveryCoordinates: true,
        clearProviderRate: true,
      })
    );

    expect(input.setCheckoutFields).not.toHaveBeenCalledWith({
      deliveryCoordinates: null,
    });
    expect(input.setCheckoutField).toHaveBeenCalledWith(
      'selectedProviderRateId',
      ''
    );
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
  });
});
