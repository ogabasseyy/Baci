import { describe, expect, it, jest } from '@jest/globals';
import type { UseFormSetValue } from 'react-hook-form';
import type { ShippingAddressInput } from '@/lib/validation';
import { createCheckoutShippingHandlers } from './checkout-shipping-handlers';

type HandlerParams = Parameters<typeof createCheckoutShippingHandlers>[0];

function createParams(overrides: Partial<HandlerParams>): HandlerParams {
  return {
    committedAddress: '',
    currentShippingQuoteContextKey: '',
    deliveryCoordinates: null,
    deliveryMethod: 'door',
    googleSuggestedCityRef: { current: null },
    quoteSelection: { selectedQuoteId: '', shippingQuotes: [] },
    requestShippingQuotes: jest.fn(),
    resolvedShippingQuoteContextKey: '',
    savedDoorAddressRef: { current: null },
    setCitySearch: jest.fn(),
    setCommittedAddress: jest.fn(),
    setDeliveryCoordinates: jest.fn(),
    setDeliveryMethod: jest.fn(),
    setResolvedShippingQuoteContextKey: jest.fn(),
    setSelectedQuoteId: jest.fn(),
    setShowCityPicker: jest.fn(),
    setShowStatePicker: jest.fn(),
    setValue: jest.fn<UseFormSetValue<ShippingAddressInput>>(),
    shippingQuoteAbortRef: { current: null },
    shippingStates: [],
    stationPickupQuote: undefined,
    watchedAddress: '',
    watchedCity: '',
    watchedState: '',
    ...overrides,
  };
}

describe('Google state-name city validation', () => {
  it('accepts a geocoded city with the same name as its state before cities load', () => {
    const googleSuggestedCityRef = { current: null as string | null };
    const setValue = jest.fn<UseFormSetValue<ShippingAddressInput>>();

    createCheckoutShippingHandlers(
      createParams({
        googleSuggestedCityRef,
        setValue,
        shippingCities: [],
        shippingCitiesState: '',
        shippingStates: ['Lagos'],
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

    expect(googleSuggestedCityRef.current).toBeNull();
    expect(setValue).toHaveBeenCalledWith('city', 'Lagos', {
      shouldValidate: true,
    });
  });

  it('ignores a previous state list for a geocoded city with the same name as its state', () => {
    const googleSuggestedCityRef = { current: null as string | null };
    const setValue = jest.fn<UseFormSetValue<ShippingAddressInput>>();

    createCheckoutShippingHandlers(
      createParams({
        googleSuggestedCityRef,
        setValue,
        shippingCities: ['Ikeja'],
        shippingCitiesState: 'Lagos',
        shippingStates: ['Kano'],
      })
    ).handleDeliveryAddressSelect(
      {
        city: 'Kano',
        country: 'Nigeria',
        formattedAddress: 'Kano, Nigeria',
        latitude: 12,
        longitude: 8.5,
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
    expect(googleSuggestedCityRef.current).toBeNull();
  });
});

describe('state picker city reset', () => {
  it('clears the city without validating it before the City picker is touched', () => {
    const setValue = jest.fn<UseFormSetValue<ShippingAddressInput>>();
    const setShowStatePicker = jest.fn();

    createCheckoutShippingHandlers(
      createParams({ setShowStatePicker, setValue })
    ).handleSelectState('Lagos');

    expect(setValue).toHaveBeenCalledWith('state', 'Lagos', {
      shouldValidate: true,
    });
    expect(setValue).toHaveBeenCalledWith('city', '', {
      shouldValidate: false,
    });
    expect(setValue).not.toHaveBeenCalledWith('city', '', {
      shouldValidate: true,
    });
    expect(setShowStatePicker).toHaveBeenCalledWith(false);
  });
});
