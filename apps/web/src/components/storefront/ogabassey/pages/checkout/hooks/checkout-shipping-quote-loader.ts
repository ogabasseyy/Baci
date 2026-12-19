import { trackCheckoutProgress } from '@/lib/posthog/checkout-progress';
import { loadNigeriaRecoveryPin } from '@/lib/shipping/load-nigeria-recovery-pin';
import { normalizeShippingQuoteResponse } from '@/lib/shipping/quote-response';
import {
  type QuoteCartItemSource,
  toClientQuoteItemPayload,
} from '@/lib/shipping/to-client-quote-item-payload';
import { findQuoteByStableIdentity } from '../find-quote-by-stable-identity';
import { isCheckoutDeliveryAddressReady } from '../is-checkout-delivery-address-ready';
import { shouldFetchCheckoutShippingQuotes } from '../should-fetch-checkout-shipping-quotes';
import type { ShippingQuote } from '../types';
import { getPreferredDoorQuoteId } from '../utils';
import { buildCheckoutShippingQuoteRequestKey } from './build-checkout-shipping-quote-request-key';

export const CHECKOUT_QUOTE_TIMEOUT_MS = 15_000;

type QuoteCartItem = QuoteCartItemSource;

interface QuoteReceiver {
  address: string;
  state: string;
  city: string;
  phone: string;
  fName: string;
  lName: string;
  email: string;
  merchantId?: string;
  deliveryPreference: 'door' | 'pickup_station';
  merchantRatesOnly?: boolean;
  latitude?: number;
  longitude?: number;
  /** Merchant-country display name (e.g. 'Nigeria', 'India') — no longer hardcoded to Nigeria. */
  country: string;
  /** Merchant-country ISO code (e.g. 'NG', 'IN'), drives country-aware merchant zone matching. */
  countryCode: string;
  /** Merchant-currency subtotal used for free and price-tier shipping rates. */
  cartSubtotal: number;
}

interface QuoteState {
  activeAbortController: { current: AbortController | null };
  currentRequestKey: string;
  force: boolean;
  /** Previously chosen quote to restore after reload when still present. */
  preferredSelectedQuoteId?: string;
  /** Stable carrier rate id used when quote UUIDs rotate on refresh. */
  preferredProviderRateId?: string;
  requestSequence: { current: number };
  setIsLoadingQuotes: (loading: boolean) => void;
  setResolvedQuoteRequestKey: (key: string) => void;
  setSelectedQuoteId: (id: string) => void;
  setSelectedProviderRateId?: (providerRateId: string) => void;
  setShippingQuotes: (quotes: ShippingQuote[]) => void;
  /** Called when a restored preference no longer matches any returned quote. */
  onPreferredQuoteMissing?: () => void;
  /**
   * When true, a missing preferred quote clears selection instead of applying
   * the initial-load default (resume/payment restore). Method switches leave
   * this false so an incompatible prior ID does not wipe the new method's
   * first station/door choice.
   */
  requirePreferredQuoteMatch?: boolean;
}

export function invalidatePendingQuoteRequests(
  requestSequence: { current: number },
  activeAbortController?: { current: AbortController | null }
) {
  activeAbortController?.current?.abort();
  if (activeAbortController) activeAbortController.current = null;
  requestSequence.current += 1;
  return requestSequence.current;
}

export async function loadCheckoutShippingQuotes(
  receiver: QuoteReceiver,
  cart: QuoteCartItem[],
  state: QuoteState
) {
  const hasCityState = Boolean(receiver.city.trim() && receiver.state.trim());
  const mayFetch = shouldFetchCheckoutShippingQuotes({
    deliveryMethod:
      receiver.deliveryPreference === 'pickup_station'
        ? 'pickup_station'
        : 'door',
    isStreetReady: isCheckoutDeliveryAddressReady(receiver),
    hasCityState,
  });
  if (!mayFetch) {
    invalidatePendingQuoteRequests(
      state.requestSequence,
      state.activeAbortController
    );
    clearQuotes(state);
    state.setIsLoadingQuotes(false);
    return;
  }
  // Pickup quotes may run without a street; the quotes schema still needs a
  // nonempty address string, so fall back to city/state for that preference.
  const addressForRequest =
    receiver.deliveryPreference === 'pickup_station' && !receiver.address.trim()
      ? [receiver.city.trim(), receiver.state.trim()].filter(Boolean).join(', ')
      : receiver.address;
  const requestReceiver = { ...receiver, address: addressForRequest };
  const requestKey = buildCheckoutShippingQuoteRequestKey(requestReceiver, cart);
  if (!state.force && requestKey === state.currentRequestKey) return;
  const requestKeyChanged = requestKey !== state.currentRequestKey;
  const requestSequence = invalidatePendingQuoteRequests(
    state.requestSequence,
    state.activeAbortController
  );
  const isLatestRequest = () =>
    state.requestSequence.current === requestSequence;
  const abortController = new AbortController();
  state.activeAbortController.current = abortController;
  let didTimeout = false;
  const timeoutId = setTimeout(() => {
    didTimeout = true;
    abortController.abort();
  }, CHECKOUT_QUOTE_TIMEOUT_MS);

  // Clear stale prices during refresh. Preferred IDs remain available for restoration.
  if (requestKeyChanged) {
    state.setSelectedQuoteId('');
    state.setSelectedProviderRateId?.('');
  }

  state.setIsLoadingQuotes(true);
  trackCheckoutProgress('quote_requested');

  try {
    let merchantRatesOnly = requestReceiver.merchantRatesOnly;
    if (merchantRatesOnly === undefined) {
      if (
        requestReceiver.countryCode === 'NG' &&
        requestReceiver.deliveryPreference !== 'pickup_station'
      ) {
        const lat = requestReceiver.latitude ?? Number.NaN;
        const lng = requestReceiver.longitude ?? Number.NaN;
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          try {
            const isNigeriaRecoveryPin = await loadNigeriaRecoveryPin(
              abortController.signal
            );
            if (!isLatestRequest()) return;
            if (didTimeout) {
              throw new DOMException(
                'Shipping quote request timed out',
                'AbortError'
              );
            }
            if (abortController.signal.aborted) return;
            merchantRatesOnly = !isNigeriaRecoveryPin(lat, lng);
          } catch (importError) {
            if (!isLatestRequest()) return;
            if (didTimeout || abortController.signal.aborted) {
              throw importError;
            }
            console.warn(
              'Failed to load Nigeria boundary geometry; falling back to merchant rates only:',
              importError
            );
            merchantRatesOnly = true;
          }
        } else {
          merchantRatesOnly = true;
        }
      } else {
        merchantRatesOnly = false;
      }
    }

    const response = await fetch('/api/shipping/quotes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-baci-client': 'web-storefront',
      },
      body: JSON.stringify({
        merchant_rates_only: merchantRatesOnly,
        deliveryPreference: requestReceiver.deliveryPreference,
        merchantId: requestReceiver.merchantId || undefined,
        receiver: {
          name:
            `${requestReceiver.fName} ${requestReceiver.lName}`.trim() ||
            'Valued Customer',
          email: requestReceiver.email || 'guest@example.com',
          phone: requestReceiver.phone || '',
          address: requestReceiver.address,
          city: requestReceiver.city,
          state: requestReceiver.state,
          // Country is derived from the merchant (not hardcoded Nigeria) so a
          // non-NG merchant quotes against its own country-aware zones/rates.
          country: requestReceiver.country,
          countryCode: requestReceiver.countryCode,
          ...(Number.isFinite(requestReceiver.latitude) &&
          Number.isFinite(requestReceiver.longitude)
            ? {
                latitude: requestReceiver.latitude,
                longitude: requestReceiver.longitude,
              }
            : {}),
        },
        items: cart.map(toClientQuoteItemPayload),
        // Catalog subtotal lets the route evaluate merchant free-over /
        // price-tier rate conditions at quote time (advisory; order creation
        // re-derives the fee server-side).
        cart_subtotal: requestReceiver.cartSubtotal,
        // Opt-in: this client can thread a merchant rate's synthetic
        // `mrate_<uuid>` id back as `shipping_rate_id`, so the route may return
        // (otherwise gated) merchant-configured rates.
        supports_merchant_rates: true,
      }),
      signal: abortController.signal,
    });

    if (response.ok) {
      const data: unknown = await response.json();
      if (!isLatestRequest()) return;
      const { quotes } = normalizeShippingQuoteResponse(data);
      trackCheckoutProgress(quotes.length ? 'quote_received' : 'quote_empty');
      state.setShippingQuotes(quotes);
      state.setResolvedQuoteRequestKey(requestKey);
      const preferredQuote = findQuoteByStableIdentity(quotes, {
        quoteId: state.preferredSelectedQuoteId,
        providerRateId: state.preferredProviderRateId,
      });
      const wantedRestore = Boolean(
        state.preferredSelectedQuoteId?.trim() ||
          state.preferredProviderRateId?.trim()
      );
      if (preferredQuote) {
        state.setSelectedQuoteId(String(preferredQuote.id));
        state.setSelectedProviderRateId?.(
          preferredQuote.providerRateId?.trim() || ''
        );
      } else if (wantedRestore && state.requirePreferredQuoteMatch) {
        // Persisted checkout may already be on payment; do not silently swap
        // carriers/fees — clear selection and force delivery reselection.
        state.setSelectedQuoteId('');
        state.setSelectedProviderRateId?.('');
        state.onPreferredQuoteMissing?.();
      } else {
        const preferredQuoteId =
          requestReceiver.deliveryPreference === 'pickup_station'
            ? quotes.find((quote) => quote.isStationPickup)?.id
            : getPreferredDoorQuoteId(quotes);
        if (preferredQuoteId) {
          state.setSelectedQuoteId(String(preferredQuoteId));
          const selected = quotes.find(
            (quote) => String(quote.id) === String(preferredQuoteId)
          );
          state.setSelectedProviderRateId?.(
            selected?.providerRateId?.trim() || ''
          );
        } else {
          state.setSelectedQuoteId('');
          state.setSelectedProviderRateId?.('');
        }
      }
    } else {
      console.warn('Failed to fetch quotes:', response.status);
      if (isLatestRequest()) {
        trackCheckoutProgress('quote_failed', { reason: 'http' });
        clearQuotes(state);
      }
    }
  } catch (error) {
    const isAbortError =
      error instanceof DOMException && error.name === 'AbortError';
    if (abortController.signal.aborted && !isLatestRequest()) return;
    if (didTimeout) {
      console.warn('Shipping quote request timed out');
    } else if (isAbortError) {
      return;
    } else {
      console.error('Error fetching shipping quotes:', error);
    }
    if (isLatestRequest()) {
      trackCheckoutProgress('quote_failed', {
        reason: didTimeout ? 'timeout' : 'request',
      });
      clearQuotes(state);
    }
  } finally {
    clearTimeout(timeoutId);
    if (state.activeAbortController.current === abortController) {
      state.activeAbortController.current = null;
    }
    if (isLatestRequest()) state.setIsLoadingQuotes(false);
  }
}

function clearQuotes(state: QuoteState) {
  state.setShippingQuotes([]);
  state.setResolvedQuoteRequestKey('');
  state.setSelectedQuoteId('');
  state.setSelectedProviderRateId?.('');
}
