import { describe, expect, it, jest } from '@jest/globals';
import type { UseFormSetValue } from 'react-hook-form';
import type { ShippingAddressInput } from '@/lib/validation';
import { createCheckoutShippingHandlers } from './checkout-shipping-handlers';

type HandlerParams = Parameters<typeof createCheckoutShippingHandlers>[0];

function createParams(overrides: Partial<HandlerParams>): HandlerParams {
  return {
    currentShippingQuoteContextKey: '',
    deliveryCoordinates: null,
    deliveryMethod: 'door',
    quoteSelection: { selectedQuoteId: '', shippingQuotes: [] },
    requestShippingQuotes: jest.fn(),
    resolvedShippingQuoteContextKey: '',
    savedDoorAddressRef: { current: null },
    setCommittedAddress: jest.fn(),
    setDeliveryCoordinates: jest.fn(),
    setDeliveryMethod: jest.fn(),
    setResolvedShippingQuoteContextKey: jest.fn(),
    setSelectedQuoteId: jest.fn(),
    setValue: jest.fn<UseFormSetValue<ShippingAddressInput>>(),
    shippingQuoteAbortRef: { current: null },
    stationPickupQuote: undefined,
    watchedAddress: '',
    watchedCity: '',
    watchedState: '',
    ...overrides,
  };
}

describe('Google state-name city validation', () => {
  it('accepts a geocoded city with the same name as its state', () => {
    const setValue = jest.fn<UseFormSetValue<ShippingAddressInput>>();

    createCheckoutShippingHandlers(
      createParams({
        setValue,
      })
    ).handleDeliveryAddressSelect(
      {
        city: 'Lagos',
        country: 'Nigeria',
        formattedAddress: '2 Olaide Tomori St, Ikeja, Lagos, Nigeria',
        latitude: 6.6018,
        longitude: 3.3515,
        route: 'Olaide Tomori St',
        state: 'Lagos',
        streetNumber: '2',
        zip: '101233',
      },
      jest.fn()
    );

    expect(setValue).toHaveBeenCalledWith('city', 'Lagos', {
      shouldValidate: true,
    });
  });

  it('uses Google locality even without coordinates', () => {
    const setValue = jest.fn<UseFormSetValue<ShippingAddressInput>>();

    createCheckoutShippingHandlers(
      createParams({
        setValue,
      })
    ).handleDeliveryAddressSelect(
      {
        city: 'Kano',
        country: 'Nigeria',
        formattedAddress: 'Kano, Nigeria',
        route: 'Kano',
        state: 'Kano',
        streetNumber: '',
        zip: '',
      },
      jest.fn()
    );

    expect(setValue).toHaveBeenCalledWith('city', 'Kano', {
      shouldValidate: true,
    });
  });
});
