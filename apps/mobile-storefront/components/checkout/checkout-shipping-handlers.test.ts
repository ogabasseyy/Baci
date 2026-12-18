import { describe, expect, it, jest } from '@jest/globals';
import type { MutableRefObject } from 'react';
import type { UseFormSetValue } from 'react-hook-form';
import type { ShippingAddressInput } from '@/lib/validation';
import { createCheckoutShippingHandlers } from './checkout-shipping-handlers';
import { AIRPORT_QUOTE_ID } from './checkout-step-helpers';

type HandlerParams = Parameters<typeof createCheckoutShippingHandlers>[0];
type SavedDoorAddress = NonNullable<
  HandlerParams['savedDoorAddressRef']['current']
>;

function createParams(overrides: Partial<HandlerParams> = {}): HandlerParams {
  return {
    currentShippingQuoteContextKey: 'quote-context',
    deliveryCoordinates: { latitude: 4.8156, longitude: 7.0498 },
    deliveryMethod: 'door',
    quoteSelection: { selectedQuoteId: '', shippingQuotes: [] },
    requestShippingQuotes: jest.fn(),
    resolvedShippingQuoteContextKey: 'quote-context',
    savedDoorAddressRef: { current: null },
    setCommittedAddress: jest.fn(),
    setDeliveryCoordinates: jest.fn(),
    setDeliveryMethod: jest.fn(),
    setResolvedShippingQuoteContextKey: jest.fn(),
    setSelectedQuoteId: jest.fn(),
    setValue: jest.fn() as jest.MockedFunction<
      UseFormSetValue<ShippingAddressInput>
    >,
    shippingQuoteAbortRef: { current: null },
    stationPickupQuote: undefined,
    watchedAddress: '1 Airport Road, Port Harcourt',
    watchedCity: 'Port Harcourt',
    watchedState: 'Rivers',
    ...overrides,
  };
}

describe('createCheckoutShippingHandlers', () => {
  it('trusts a complete Google location without routing its city through the fallback list', () => {
    const setValue = jest.fn() as jest.MockedFunction<
      UseFormSetValue<ShippingAddressInput>
    >;
    const setDeliveryCoordinates = jest.fn();

    createCheckoutShippingHandlers(
      createParams({
        setDeliveryCoordinates,
        setValue,
      })
    ).handleDeliveryAddressSelect(
      {
        city: 'Ikeja',
        country: 'Nigeria',
        formattedAddress: '2 Olaide Tomori St, Ikeja, Lagos 101233, Nigeria',
        latitude: 6.6018,
        longitude: 3.3515,
        route: 'Olaide Tomori St',
        state: 'Lagos',
        streetNumber: '',
        zip: '101233',
      },
      jest.fn()
    );

    expect(setValue).toHaveBeenCalledWith('city', 'Ikeja', {
      shouldValidate: true,
    });
    expect(setValue).toHaveBeenCalledWith('state', 'Lagos', {
      shouldValidate: true,
    });
    expect(setDeliveryCoordinates).toHaveBeenCalledWith({
      latitude: 6.6018,
      longitude: 3.3515,
    });
  });

  it('fills the hidden destination from one typed address', () => {
    const params = createParams({});
    createCheckoutShippingHandlers(params).handleDeliveryAddressTextChange(
      '3 Allen Ave, Ikeja, Lagos',
      jest.fn()
    );
    expect(params.setValue).toHaveBeenCalledWith(
      'city',
      'Ikeja',
      expect.anything()
    );
    expect(params.setValue).toHaveBeenCalledWith(
      'state',
      'Lagos',
      expect.anything()
    );
    expect(params.setDeliveryCoordinates).toHaveBeenCalledWith(null);
  });

  it('clears the old Google destination when the shopper edits the street', () => {
    const params = createParams({});
    createCheckoutShippingHandlers(params).handleDeliveryAddressTextChange(
      'New address',
      jest.fn()
    );
    expect(params.setDeliveryCoordinates).toHaveBeenCalledWith(null);
    expect(params.setValue).toHaveBeenCalledWith('city', '', {
      shouldValidate: false,
    });
    expect(params.setValue).toHaveBeenCalledWith('state', '', {
      shouldValidate: false,
    });
  });

  it('resets manual location values when the street is cleared', () => {
    const params = createParams({
      deliveryCoordinates: null,
    });
    createCheckoutShippingHandlers(params).handleDeliveryAddressTextChange(
      '',
      jest.fn()
    );
    expect(params.setValue).toHaveBeenCalledWith('city', '', {
      shouldValidate: false,
    });
    expect(params.setValue).toHaveBeenCalledWith('state', '', {
      shouldValidate: false,
    });
  });

  it('restores Google coordinates when returning from pickup to road', () => {
    const coordinates = { latitude: 4.8156, longitude: 7.0498 };
    const savedDoorAddressRef = {
      current: null,
    } as MutableRefObject<SavedDoorAddress | null>;
    createCheckoutShippingHandlers(
      createParams({ deliveryCoordinates: coordinates, savedDoorAddressRef })
    ).handleSelectDeliveryMethod('pickup_station');
    expect(savedDoorAddressRef.current?.coordinates).toEqual(coordinates);

    const setDeliveryCoordinates = jest.fn();
    createCheckoutShippingHandlers(
      createParams({
        deliveryCoordinates: null,
        deliveryMethod: 'pickup_station',
        savedDoorAddressRef,
        setDeliveryCoordinates,
      })
    ).handleSelectDeliveryMethod('door');

    expect(setDeliveryCoordinates).toHaveBeenCalledWith(coordinates);
  });

  it('restores a saved road address without inventing missing coordinates', () => {
    const setDeliveryCoordinates = jest.fn();
    const requestShippingQuotes = jest.fn();
    const savedDoorAddressRef = {
      current: {
        address: '1 Airport Road, Port Harcourt',
        city: 'Port Harcourt',
        coordinates: null,
        state: 'Rivers',
      },
    } as MutableRefObject<SavedDoorAddress | null>;

    createCheckoutShippingHandlers(
      createParams({
        deliveryMethod: 'pickup_station',
        requestShippingQuotes,
        savedDoorAddressRef,
        setDeliveryCoordinates,
      })
    ).handleSelectDeliveryMethod('door');

    expect(setDeliveryCoordinates).toHaveBeenCalledWith(null);
    expect(requestShippingQuotes).not.toHaveBeenCalled();
  });

  it('does not preserve a station GoFaster quote when switching to airport', () => {
    const setSelectedQuoteId = jest.fn();
    createCheckoutShippingHandlers(
      createParams({
        deliveryMethod: 'pickup_station',
        quoteSelection: {
          selectedQuoteId: 'station-gofaster',
          shippingQuotes: [
            {
              id: 'station-gofaster',
              displayName: 'Pickup at PHC - GoFaster',
              isStationPickup: true,
              price: 10000,
              provider: 'GIGL',
              serviceTier: 'Station Pickup - GoFaster',
            },
          ],
        },
        setSelectedQuoteId,
      })
    ).handleSelectDeliveryMethod('airport');

    expect(setSelectedQuoteId).toHaveBeenLastCalledWith(AIRPORT_QUOTE_ID);
  });
});
