import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { UseFormSetValue } from 'react-hook-form';
import type { FetchQuotesArgs } from '@/components/checkout/checkout-shipping.helpers';
import type { PlaceDetails } from '@/components/ui/AddressAutocomplete';
import type { ShippingAddressInput } from '@/lib/validation';
import type { CartItem } from '@/stores/cart-store';
import { useCheckoutShipping } from './use-checkout-shipping';

const mockFetchStates = jest.fn<(apiBaseUrl: string) => Promise<string[]>>();
const mockFetchCities =
  jest.fn<
    (
      apiBaseUrl: string,
      state: string,
      signal: AbortSignal
    ) => Promise<string[]>
  >();
const mockFetchShippingQuotes =
  jest.fn<(args: FetchQuotesArgs) => Promise<void>>();
const mockSetValue = jest.fn() as jest.MockedFunction<
  UseFormSetValue<ShippingAddressInput>
>;

jest.mock('./checkout-shipping-requests', () => ({
  fetchCheckoutShippingCities: (
    apiBaseUrl: string,
    state: string,
    signal: AbortSignal
  ) => mockFetchCities(apiBaseUrl, state, signal),
  fetchCheckoutShippingStates: (apiBaseUrl: string) =>
    mockFetchStates(apiBaseUrl),
}));

jest.mock('@/components/checkout/checkout-shipping.helpers', () => ({
  ...jest.requireActual<
    typeof import('@/components/checkout/checkout-shipping.helpers')
  >('@/components/checkout/checkout-shipping.helpers'),
  fetchShippingQuotes: (args: FetchQuotesArgs) => mockFetchShippingQuotes(args),
}));

const cartItem: CartItem = {
  id: 'line-1',
  name: 'iPhone 13',
  price: 500_000,
  product_id: 'product-1',
  quantity: 1,
  slug: 'iphone-13',
};

type ShippingParams = Parameters<typeof useCheckoutShipping>[0];

function createParams(overrides: Partial<ShippingParams> = {}): ShippingParams {
  return {
    apiBaseUrl: 'https://api.example.com',
    customer: null,
    items: [cartItem],
    setValue: mockSetValue,
    watchedAddress: '',
    watchedCity: '',
    watchedEmail: '',
    watchedFirstName: '',
    watchedLastName: '',
    watchedPhone: '',
    watchedState: '',
    ...overrides,
  };
}

function createPlace(overrides: Partial<PlaceDetails> = {}): PlaceDetails {
  return {
    city: 'ikeja',
    country: 'Nigeria',
    formattedAddress: '1 Test Way, Ikeja',
    route: 'Test Way',
    state: 'Lagos',
    streetNumber: '1',
    zip: '',
    ...overrides,
  };
}

describe('useCheckoutShipping Google city resolution', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchStates.mockResolvedValue(['Lagos']);
    mockFetchCities.mockResolvedValue(['Ikeja', 'Yaba']);
    mockFetchShippingQuotes.mockResolvedValue(undefined);
  });

  it('uses a Places locality without coordinates or a carrier list', () => {
    const { result } = renderHook(() => useCheckoutShipping(createParams()));
    act(() =>
      result.current.handleDeliveryAddressSelect(
        createPlace({ city: 'Magodo' }),
        jest.fn()
      )
    );
    expect(mockSetValue).toHaveBeenCalledWith('city', 'Magodo', {
      shouldValidate: true,
    });
    expect(mockFetchCities).not.toHaveBeenCalled();
  });

  it('uses a supplied LGA when the locality is missing', () => {
    const { result } = renderHook(() => useCheckoutShipping(createParams()));
    act(() =>
      result.current.handleDeliveryAddressSelect(
        createPlace({
          city: '',
          lga: 'Ikeja',
          formattedAddress: '12 First St, Lagos',
        }),
        jest.fn()
      )
    );
    expect(mockSetValue).toHaveBeenCalledWith('city', 'Ikeja', {
      shouldValidate: true,
    });
  });

  it('quotes a geocoded Lagos address without requesting the manual city list', async () => {
    const { rerender, result } = renderHook(
      (props: ShippingParams) => useCheckoutShipping(props),
      { initialProps: createParams() }
    );
    const place = createPlace({
      city: 'Lagos',
      latitude: 6.6018,
      longitude: 3.3515,
    });
    act(() => result.current.handleDeliveryAddressSelect(place, jest.fn()));
    expect(mockSetValue).toHaveBeenCalledWith('city', 'Lagos', {
      shouldValidate: true,
    });
    rerender(
      createParams({
        watchedAddress: place.formattedAddress,
        watchedState: 'Lagos',
        watchedCity: 'Lagos',
      })
    );
    await waitFor(() =>
      expect(mockFetchShippingQuotes).toHaveBeenCalledWith(
        expect.objectContaining({
          city: 'Lagos',
          state: 'Lagos',
          latitude: place.latitude,
          longitude: place.longitude,
        })
      )
    );
    expect(mockFetchCities).not.toHaveBeenCalled();
    expect(mockFetchStates).not.toHaveBeenCalled();
  });

  it('refreshes a typed quote when Google supplies coordinates for the same text', async () => {
    const address = '12 Allen Ave, Ikeja, Lagos';
    const params = createParams({
      watchedAddress: address,
      watchedCity: 'Ikeja',
      watchedState: 'Lagos',
    });
    mockFetchShippingQuotes.mockImplementationOnce(async (args) => {
      args.setResolvedShippingQuoteContextKey(args.quoteContextKey);
    });
    const { result } = renderHook(() => useCheckoutShipping(params));
    await waitFor(() =>
      expect(result.current.isCurrentQuoteContext).toBe(true)
    );
    act(() =>
      result.current.handleDeliveryAddressSelect(
        createPlace({
          formattedAddress: address,
          city: 'Ikeja',
          latitude: 6.6,
          longitude: 3.35,
        }),
        jest.fn()
      )
    );
    expect(mockFetchShippingQuotes).toHaveBeenLastCalledWith(
      expect.objectContaining({ latitude: 6.6, longitude: 3.35 })
    );
  });
});
