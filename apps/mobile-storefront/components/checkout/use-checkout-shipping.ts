import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { fetchShippingQuotes } from '@/components/checkout/checkout-shipping.helpers';
import {
  getDefaultPickupQuoteId,
  getShippingQuoteMode,
} from '@/components/checkout/checkout-station-pickup';
import {
  findSelectedQuote,
  getDeliveryMethodFee,
  getShippingProviderForMethod as getProvider,
  getQuotePreference,
  requiresQuote,
} from '@/components/checkout/checkout-step-helpers';
import { buildShippingQuoteContextKey } from '@/lib/shipping-quotes';
import { createCheckoutShippingHandlers } from './checkout-shipping-handlers';
import type { DeliveryMethod, ShippingQuote } from './types';
import { useApplyDeliveryFallback } from './use-apply-delivery-fallback';
import type {
  SavedDoorAddress,
  UseCheckoutShippingParams,
} from './use-checkout-shipping.types';
export function useCheckoutShipping({
  apiBaseUrl,
  customer,
  items,
  setValue,
  watchedAddress,
  watchedCity,
  watchedEmail,
  watchedFirstName,
  watchedLastName,
  watchedPhone,
  watchedState,
}: UseCheckoutShippingParams) {
  const [deliveryMethod, setDeliveryMethod] = useState<DeliveryMethod>('door');
  const [shippingQuotes, setShippingQuotes] = useState<ShippingQuote[]>([]);
  const [selectedQuoteId, setSelectedQuoteId] = useState('');
  const [resolvedQuoteKey, setResolvedQuoteKey] = useState('');
  const [resolvedPreference, setResolvedPreference] = useState<
    '' | 'door' | 'pickup_station'
  >('');
  const [isLoadingQuotes, setIsLoadingQuotes] = useState(false);
  const [committedAddress, setCommittedAddress] = useState('');
  const [deliveryCoordinates, setDeliveryCoordinates] =
    useState<SavedDoorAddress['coordinates']>(null);
  const savedDoorAddressRef = useRef<SavedDoorAddress | null>(null);
  const shippingQuoteAbortRef = useRef<AbortController | null>(null);
  const addressKey = buildShippingQuoteContextKey(
    watchedState,
    watchedCity,
    items,
    watchedAddress || `${watchedCity}, ${watchedState}`
  );
  const activeDeliveryCoordinates =
    watchedAddress === committedAddress ? deliveryCoordinates : null;
  // Selecting the same address from Places can change the nearest station.
  const currentShippingQuoteContextKey =
    addressKey && activeDeliveryCoordinates
      ? `${addressKey}::${activeDeliveryCoordinates.latitude},${activeDeliveryCoordinates.longitude}`
      : addressKey;
  const {
    canUsePickupStation,
    currentQuotePreference,
    hasResolvedDeliveryLocation,
    isCurrentQuoteContext,
    stationPickupQuote,
    usesDoorQuotes,
    usesPickupQuotes,
    usesProviderPickup,
  } = getShippingQuoteMode({
    city: watchedCity,
    deliveryMethod,
    resolvedPreference,
    resolvedQuoteKey,
    shippingQuoteContextKey: currentShippingQuoteContextKey,
    shippingQuotes,
    state: watchedState,
  });
  useApplyDeliveryFallback({
    canUsePickupStation,
    deliveryMethod,
    hasResolvedDeliveryLocation,
    selectedQuoteId,
    setDeliveryMethod,
    setSelectedQuoteId,
    shippingQuotes,
    watchedCity,
    watchedState,
  });
  const resetQuotes = (abortPendingRequest = false) => {
    if (abortPendingRequest) shippingQuoteAbortRef.current?.abort();
    setIsLoadingQuotes(false);
    setShippingQuotes([]);
    setSelectedQuoteId('');
    setResolvedQuoteKey('');
    setResolvedPreference('');
  };
  const requestShippingQuotes = (shouldResetSelection: boolean) => {
    const deliveryPreference = getQuotePreference(deliveryMethod);
    const controller = new AbortController();
    shippingQuoteAbortRef.current = controller;
    void fetchShippingQuotes({
      apiUrl: apiBaseUrl,
      state: watchedState,
      city: watchedCity,
      latitude: activeDeliveryCoordinates?.latitude,
      longitude: activeDeliveryCoordinates?.longitude,
      items,
      customer,
      watchedFirstName,
      watchedLastName,
      watchedPhone,
      watchedAddress,
      watchedEmail,
      deliveryPreference,
      setIsLoadingQuotes,
      setSelectedQuoteId: (quoteId) => {
        if (deliveryPreference === 'pickup_station' && shouldResetSelection) {
          setSelectedQuoteId(getDefaultPickupQuoteId(watchedState, quoteId));
          return;
        }
        setSelectedQuoteId(quoteId);
      },
      setResolvedShippingQuoteContextKey: (key) => {
        setResolvedQuoteKey(key);
        setResolvedPreference(key ? deliveryPreference : '');
      },
      setShippingQuotes,
      previousSelectedQuoteId: shouldResetSelection ? null : selectedQuoteId,
      quoteContextKey: currentShippingQuoteContextKey,
      shouldResetSelection,
      signal: controller.signal,
    }).catch(() => setIsLoadingQuotes(false));
  };
  const requestShippingQuotesFromEffect = useEffectEvent(requestShippingQuotes);
  const quotesSuspendReason = watchedState && watchedCity ? null : 'address';
  const [priorSuspend, setPriorSuspend] = useState(quotesSuspendReason);
  if (priorSuspend !== quotesSuspendReason) {
    setPriorSuspend(quotesSuspendReason);
    if (quotesSuspendReason !== null && deliveryMethod !== 'airport') {
      resetQuotes(); // Render-phase clears defer abort to effect cleanup.
    }
  }
  useEffect(() => {
    shippingQuoteAbortRef.current?.abort();
    if (
      (!usesDoorQuotes && !usesPickupQuotes) ||
      !watchedState ||
      !watchedCity ||
      isCurrentQuoteContext
    ) {
      shippingQuoteAbortRef.current = null;
      return;
    }
    requestShippingQuotesFromEffect(
      resolvedQuoteKey !== currentShippingQuoteContextKey ||
        resolvedPreference !== currentQuotePreference
    );
    return () => shippingQuoteAbortRef.current?.abort();
  }, [
    currentShippingQuoteContextKey,
    currentQuotePreference,
    isCurrentQuoteContext,
    resolvedQuoteKey,
    resolvedPreference,
    usesDoorQuotes,
    usesPickupQuotes,
    watchedCity,
    watchedState,
  ]);
  const selectedQuote = findSelectedQuote(shippingQuotes, selectedQuoteId);
  const deliveryFee = getDeliveryMethodFee(deliveryMethod, selectedQuote);
  const requiresShippingQuote =
    Boolean(currentShippingQuoteContextKey) &&
    requiresQuote(deliveryMethod, selectedQuote, usesProviderPickup);
  const handlers = createCheckoutShippingHandlers({
    currentShippingQuoteContextKey,
    deliveryCoordinates,
    deliveryMethod,
    requestShippingQuotes,
    resolvedShippingQuoteContextKey: resolvedQuoteKey,
    savedDoorAddressRef,
    setCommittedAddress,
    setDeliveryCoordinates,
    setDeliveryMethod,
    setResolvedShippingQuoteContextKey: setResolvedQuoteKey,
    setSelectedQuoteId,
    setValue,
    quoteSelection: { selectedQuoteId, shippingQuotes },
    shippingQuoteAbortRef,
    stationPickupQuote,
    watchedAddress,
    watchedCity,
    watchedState,
  });
  return {
    currentShippingQuoteContextKey,
    deliveryFee,
    deliveryMethod,
    getShippingProvider: () => getProvider(deliveryMethod, selectedQuote),
    ...handlers,
    invalidateShippingQuote: () => resetQuotes(true),
    isLoadingQuotes,
    isCurrentQuoteContext,
    resolvedShippingQuoteContextKey: resolvedQuoteKey,
    requiresShippingQuote,
    selectedQuote,
    selectedQuoteId,
    setCommittedAddress,
    setSelectedQuoteId,
    shippingQuotes,
  };
}
