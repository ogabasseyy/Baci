import { isAirportDeliveryEligible } from '@baci/shared';
import type { RefObject } from 'react';
import type { UseFormSetValue } from 'react-hook-form';
import { getDefaultPickupQuoteId } from '@/components/checkout/checkout-station-pickup';
import {
  AIRPORT_QUOTE_ID,
  isGiglGoFasterQuote,
  resolveDoorDeliveryQuoteId,
} from '@/components/checkout/checkout-step-helpers';
import type {
  DeliveryMethod,
  ShippingQuote,
} from '@/components/checkout/types';
import type { PlaceDetails } from '@/components/ui/AddressAutocomplete';
import type { ShippingAddressInput } from '@/lib/validation';
import { readCheckoutLocation } from './checkout-address-location';
import type { SavedDoorAddress } from './use-checkout-shipping.types';

interface CreateCheckoutShippingHandlersParams {
  currentShippingQuoteContextKey: string;
  deliveryCoordinates: { latitude: number; longitude: number } | null;
  deliveryMethod: DeliveryMethod;
  requestShippingQuotes: (shouldResetSelection: boolean) => void;
  resolvedShippingQuoteContextKey: string;
  savedDoorAddressRef: RefObject<SavedDoorAddress | null>;
  setCommittedAddress: (value: string) => void;
  setDeliveryCoordinates: (
    value: { latitude: number; longitude: number } | null
  ) => void;
  setDeliveryMethod: (value: DeliveryMethod) => void;
  setResolvedShippingQuoteContextKey: (value: string) => void;
  setSelectedQuoteId: (value: string) => void;
  setValue: UseFormSetValue<ShippingAddressInput>;
  quoteSelection: {
    selectedQuoteId?: string;
    shippingQuotes: ShippingQuote[];
  };
  shippingQuoteAbortRef: RefObject<AbortController | null>;
  watchedAddress: string;
  watchedCity: string;
  watchedState: string;
  stationPickupQuote?: ShippingQuote;
}

export function createCheckoutShippingHandlers({
  currentShippingQuoteContextKey,
  deliveryCoordinates,
  deliveryMethod,
  requestShippingQuotes,
  resolvedShippingQuoteContextKey,
  savedDoorAddressRef,
  setCommittedAddress,
  setDeliveryCoordinates,
  setDeliveryMethod,
  setResolvedShippingQuoteContextKey,
  setSelectedQuoteId,
  setValue,
  quoteSelection: { selectedQuoteId, shippingQuotes },
  shippingQuoteAbortRef,
  watchedAddress,
  watchedCity,
  watchedState,
  stationPickupQuote,
}: CreateCheckoutShippingHandlersParams) {
  return {
    handleDeliveryAddressSelect: (
      place: PlaceDetails,
      updateAddress: (value: string) => void
    ) => {
      const selectedAddress = place.formattedAddress || '';
      updateAddress(selectedAddress);
      setCommittedAddress(selectedAddress);
      const hasGoogleCoordinates =
        Number.isFinite(place.latitude) && Number.isFinite(place.longitude);
      setDeliveryCoordinates(
        hasGoogleCoordinates
          ? {
              latitude: place.latitude as number,
              longitude: place.longitude as number,
            }
          : null
      );
      const { city, state } = readCheckoutLocation(selectedAddress, place);
      setValue('city', city, { shouldValidate: Boolean(city) });
      setValue('state', state, { shouldValidate: Boolean(state) });
    },
    handleDeliveryAddressTextChange: (
      text: string,
      updateAddress: (value: string) => void
    ) => {
      updateAddress(text);
      if (deliveryCoordinates) setResolvedShippingQuoteContextKey('');
      setCommittedAddress('');
      setDeliveryCoordinates(null);
      const { city, state } = readCheckoutLocation(text);
      if (city !== watchedCity) {
        setValue('city', city, { shouldValidate: Boolean(city) });
      }
      if (state !== watchedState) {
        setValue('state', state, { shouldValidate: Boolean(state) });
      }
    },
    handleRetryShippingQuotes: () => {
      if (!watchedState || !watchedCity) return;
      if (shippingQuoteAbortRef.current) shippingQuoteAbortRef.current.abort();
      requestShippingQuotes(
        resolvedShippingQuoteContextKey !== currentShippingQuoteContextKey
      );
    },
    handleSelectDeliveryMethod: (method: DeliveryMethod) => {
      if (method === 'pickup_station' && deliveryMethod !== 'pickup_station') {
        savedDoorAddressRef.current = {
          address: watchedAddress,
          city: watchedCity,
          coordinates: deliveryCoordinates,
          state: watchedState,
        };
      } else if (
        method !== 'pickup_station' &&
        deliveryMethod === 'pickup_station'
      ) {
        const saved = savedDoorAddressRef.current;
        if (saved) {
          setValue('address', saved.address, { shouldValidate: false });
          setValue('city', saved.city, { shouldValidate: false });
          setValue('state', saved.state, { shouldValidate: false });
          setCommittedAddress(saved.address);
          setDeliveryCoordinates(saved.coordinates);
          savedDoorAddressRef.current = null;
        }
        setSelectedQuoteId('');
      }
      if (method === 'pickup_station') {
        setSelectedQuoteId(
          getDefaultPickupQuoteId(
            watchedState,
            stationPickupQuote ? String(stationPickupQuote.id) : ''
          )
        );
      } else if (method === 'airport') {
        const selectedQuote = shippingQuotes.find(
          (quote) => String(quote.id) === String(selectedQuoteId)
        );
        const goFasterQuote = shippingQuotes.find(isGiglGoFasterQuote);
        setSelectedQuoteId(
          selectedQuote && isGiglGoFasterQuote(selectedQuote)
            ? String(selectedQuote.id)
            : !isAirportDeliveryEligible(watchedState) && goFasterQuote
              ? String(goFasterQuote.id)
              : AIRPORT_QUOTE_ID
        );
      } else if (method === 'door') {
        setSelectedQuoteId(
          resolveDoorDeliveryQuoteId(shippingQuotes, selectedQuoteId)
        );
      }
      setDeliveryMethod(method);
    },
  };
}
