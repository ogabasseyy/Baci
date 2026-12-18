'use client';
import { useEffect, useRef, useState } from 'react';
import { getCountryByCode } from '@/lib/countries';
import { isCheckoutDeliveryAddressReady } from '../is-checkout-delivery-address-ready';
import {
  checkoutShippingQuoteDeliveryPreference,
  shouldDiscoverCheckoutPickupQuotes,
  shouldFetchCheckoutShippingQuotes,
} from '../should-fetch-checkout-shipping-quotes';
import type { ShippingQuote } from '../types';
import { resetDeliveryQuotesForAddressChange } from '../utils';
import { currentCheckoutShippingRequestKey } from './checkout-shipping-current-request-key';
import {
  invalidatePendingQuoteRequests,
  loadCheckoutShippingQuotes,
} from './checkout-shipping-quote-loader';
import type { CheckoutShippingQuotesOptions } from './checkout-shipping-quotes-options';

/** Own quote request state and address-triggered refresh while preserving loader race guards. */
export function useCheckoutShippingQuotes({
  isHydrated,
  merchantId,
  merchantCountry,
  checkoutCart,
  checkoutCartCatalogSubtotal,
  quoteItemsFingerprint,
  deliveryCoordinates,
  persistedSelectedQuoteId,
  persistedSelectedProviderRateId,
  currentStep,
  setCurrentStep,
  setCheckoutField,
  setCheckoutFields,
  setDeliveryMethod,
  deliveryMethod,
  newAddressStreet,
  newAddressState,
  newAddressCity,
  customerPhone,
  firstName,
  lastName,
  customerEmail,
  isNewAddressMode,
  addresses,
  selectedAddressId,
}: CheckoutShippingQuotesOptions) {
  const [shippingQuotes, setShippingQuotes] = useState<ShippingQuote[]>([]);
  const [isLoadingQuotes, setIsLoadingQuotes] = useState(false);
  const selectedQuoteId = persistedSelectedQuoteId || '';
  const selectedProviderRateId = persistedSelectedProviderRateId || '';
  const setSelectedQuoteId = (id: string) => {
    setCheckoutField('selectedQuoteId', id);
    const matched = shippingQuotes.find(
      (quote) => String(quote.id) === String(id)
    );
    setCheckoutField(
      'selectedProviderRateId',
      matched?.providerRateId?.trim() || ''
    );
  };
  const [resolvedQuoteRequest, setResolvedQuoteRequest] = useState<{
    key: string;
    deliveryPreference: 'door' | 'pickup_station';
  } | null>(null);
  const resolvedQuoteRequestKey = resolvedQuoteRequest?.key ?? '';
  const quoteRequestSequence = useRef(0);
  const quoteAbortController = useRef<AbortController | null>(null);
  const resetQuotesForAddressChange = (options?: {
    preserveDeliveryMethod?: boolean;
    preserveDeliveryCoordinates?: boolean;
    clearProviderRate?: boolean;
  }) => {
    invalidatePendingQuoteRequests(quoteRequestSequence, quoteAbortController);
    setIsLoadingQuotes(false);
    setResolvedQuoteRequest(null);
    if (options?.clearProviderRate) {
      setCheckoutField('selectedProviderRateId', '');
    }
    resetDeliveryQuotesForAddressChange({
      setDeliveryMethod,
      setSelectedQuoteId,
      setShippingQuotes,
      clearDeliveryCoordinates: options?.preserveDeliveryCoordinates
        ? undefined
        : () => setCheckoutFields({ deliveryCoordinates: null }),
      preserveDeliveryMethod: options?.preserveDeliveryMethod,
    });
  };
  const fetchShippingQuotes = (
    address: string,
    state: string,
    city: string,
    phone: string,
    receiverFirstName: string,
    receiverLastName: string,
    email: string,
    deliveryPreference: 'door' | 'pickup_station' = 'door',
    force = true
  ) =>
    merchantId
      ? loadCheckoutShippingQuotes(
          {
            address,
            state,
            city,
            phone,
            fName: receiverFirstName,
            lName: receiverLastName,
            email,
            merchantId: merchantId,
            deliveryPreference,
            merchantRatesOnly:
              deliveryMethod === 'pickup' ||
              (deliveryPreference === 'pickup_station' &&
                deliveryMethod !== 'pickup_station')
                ? true
                : undefined,
            latitude: deliveryCoordinates?.latitude,
            longitude: deliveryCoordinates?.longitude,
            countryCode: merchantCountry,
            country: getCountryByCode(merchantCountry)?.name ?? 'Nigeria',
            cartSubtotal: checkoutCartCatalogSubtotal,
          },
          checkoutCart,
          {
            activeAbortController: quoteAbortController,
            currentRequestKey: resolvedQuoteRequestKey,
            force,
            preferredSelectedQuoteId: selectedQuoteId || undefined,
            preferredProviderRateId: selectedProviderRateId || undefined,
            requestSequence: quoteRequestSequence,
            setResolvedQuoteRequestKey: (key) =>
              setResolvedQuoteRequest(key ? { key, deliveryPreference } : null),
            setIsLoadingQuotes,
            setSelectedQuoteId,
            setSelectedProviderRateId: (providerRateId: string) =>
              setCheckoutField('selectedProviderRateId', providerRateId),
            setShippingQuotes,
            onPreferredQuoteMissing: () => setCurrentStep('delivery'),
            requirePreferredQuoteMatch: currentStep === 'payment',
          }
        )
      : resetQuotesForAddressChange({ preserveDeliveryMethod: true });

  const isNewDeliveryAddressReady = isCheckoutDeliveryAddressReady({
    address: newAddressStreet,
    city: newAddressCity,
    state: newAddressState,
    country: getCountryByCode(merchantCountry)?.name ?? 'Nigeria',
  });
  const currentDeliveryPreference =
    deliveryMethod === 'pickup'
      ? 'pickup_station'
      : checkoutShippingQuoteDeliveryPreference({
          deliveryMethod,
          isStreetReady: !isNewAddressMode || isNewDeliveryAddressReady,
        });
  const isMerchantOnlyPickupCheck =
    deliveryMethod === 'pickup' ||
    (currentDeliveryPreference === 'pickup_station' &&
      deliveryMethod !== 'pickup_station');
  const currentRequestKey = currentCheckoutShippingRequestKey({
    isHydrated,
    merchantId,
    merchantCountry,
    checkoutCart,
    checkoutCartCatalogSubtotal,
    deliveryCoordinates,
    isNewAddressMode,
    newAddressStreet,
    newAddressCity,
    newAddressState,
    addresses,
    selectedAddressId,
    deliveryPreference: currentDeliveryPreference,
    merchantRatesOnly: isMerchantOnlyPickupCheck ? true : undefined,
  });

  // Refresh is keyed by address/cart inputs; callback identities must not trigger new quotes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: preserve input-keyed refresh semantics
  useEffect(() => {
    if (!isHydrated) return;
    if (
      deliveryMethod === 'door' ||
      deliveryMethod === 'pickup' ||
      deliveryMethod === 'pickup_station' ||
      deliveryMethod === 'airport'
    ) {
      if (!merchantId) {
        invalidatePendingQuoteRequests(
          quoteRequestSequence,
          quoteAbortController
        );
        setIsLoadingQuotes(false);
        setResolvedQuoteRequest(null);
        setShippingQuotes([]);
        return;
      }

      if (isNewAddressMode) {
        const hasCityState = Boolean(
          newAddressCity.trim() && newAddressState.trim()
        );
        if (
          (deliveryMethod === 'pickup' && hasCityState) ||
          shouldFetchCheckoutShippingQuotes({
            deliveryMethod,
            isStreetReady: isNewDeliveryAddressReady,
            hasCityState,
          }) ||
          shouldDiscoverCheckoutPickupQuotes({
            isStreetReady: isNewDeliveryAddressReady,
            hasCityState,
          })
        ) {
          fetchShippingQuotes(
            newAddressStreet,
            newAddressState,
            newAddressCity,
            customerPhone,
            firstName,
            lastName,
            customerEmail,
            currentDeliveryPreference,
            false
          );
        } else {
          resetQuotesForAddressChange({
            preserveDeliveryMethod:
              deliveryMethod === 'airport' ||
              deliveryMethod === 'pickup_station',
          });
        }
      } else {
        const saved = addresses.find((a) => a.id === selectedAddressId);
        if (saved) {
          const parts = saved.address.split(',').map((s) => s.trim());

          if (parts.length >= 2) {
            const stateCandidate = parts[parts.length - 1];
            const cityCandidate = parts[parts.length - 2];

            if (stateCandidate && cityCandidate) {
              fetchShippingQuotes(
                saved.address,
                stateCandidate,
                cityCandidate,
                saved.phone,
                firstName,
                lastName,
                customerEmail,
                currentDeliveryPreference,
                false
              );
            }
          }
        }
      }
    }
  }, [
    deliveryMethod,
    selectedAddressId,
    isNewAddressMode,
    isHydrated,
    isNewDeliveryAddressReady,
    newAddressStreet,
    newAddressState,
    newAddressCity,
    addresses,
    merchantId,
    currentRequestKey,
    quoteItemsFingerprint,
    resolvedQuoteRequestKey,
    deliveryCoordinates?.latitude,
    deliveryCoordinates?.longitude,
    checkoutCartCatalogSubtotal,
  ]);
  useEffect(
    () => () => {
      invalidatePendingQuoteRequests(
        quoteRequestSequence,
        quoteAbortController
      );
    },
    []
  );
  return {
    shippingQuotes,
    isLoadingQuotes,
    hasResolvedQuotes:
      Boolean(resolvedQuoteRequestKey) &&
      resolvedQuoteRequest?.deliveryPreference === currentDeliveryPreference &&
      resolvedQuoteRequestKey === currentRequestKey,
    selectedQuoteId,
    setSelectedQuoteId,
    resetQuotesForAddressChange,
    fetchShippingQuotes,
    isNewDeliveryAddressReady,
  };
}
