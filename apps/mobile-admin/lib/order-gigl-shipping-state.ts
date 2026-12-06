import type { QueryClient } from '@tanstack/react-query';
import type { OrderGiglStoredAddressSource } from './order-gigl-address-save-plan';
import type { OrderGiglQuote, OrderGiglReceiver } from './order-gigl-shipping';
import { sanitizeDeliveryPhone } from './sanitize';

export const GIGL_CONFIRMATION_SAFETY_MS = 30_000;
export const GIGL_POLL_INTERVAL_MS = 3_000;
export const GIGL_MAX_POLL_COUNT = 20;

export type OrderGiglShippingState =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'missing_address'
  | 'funding'
  | 'funding_pending'
  | 'polling'
  | 'error';

export interface OrderGiglWalletState {
  availableBalance: number;
  canBook: boolean;
  shortfall: number;
  boundChargeRecovery?: boolean;
  paidByBaci?: boolean;
}

export function toOrderGiglWalletState(result: OrderGiglWalletState) {
  return {
    availableBalance: result.availableBalance,
    canBook: result.canBook,
    shortfall: result.shortfall,
    ...(result.boundChargeRecovery ? { boundChargeRecovery: true } : {}),
    ...(result.paidByBaci ? { paidByBaci: true } : {}),
  };
}

export function invalidateOrderGiglFundingQueries(
  client: QueryClient,
  orderId: string
) {
  client.invalidateQueries({ queryKey: ['order', orderId] });
  client.invalidateQueries({ queryKey: ['orders'] });
  client.invalidateQueries({ queryKey: ['order-counts'] });
  client.invalidateQueries({ queryKey: ['dashboard-stats'] });
  client.invalidateQueries({ queryKey: ['merchant-wallet'] });
}

export interface OrderGiglInitialAddress {
  address?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  countryCode?: string | null;
  phone?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

export interface OrderGiglShippingParams {
  enabled: boolean;
  initialAddress?: OrderGiglInitialAddress;
  orderId: string;
  preview?: boolean;
  /** Shares previews with the background prefetch when provided. */
  previewCacheScope?: string;
  /** The order as stored, so bound quotes save typed details first. */
  storedOrder?: OrderGiglStoredAddressSource;
}

export function getOrderGiglAddressSignature(
  address?: OrderGiglInitialAddress
) {
  return JSON.stringify([
    address?.address,
    address?.city,
    address?.state,
    address?.country?.trim().toLowerCase() || undefined,
    address?.countryCode?.trim().toUpperCase() || undefined,
    address?.phone,
    address?.latitude,
    address?.longitude,
  ]);
}

export function toOrderGiglAddressDraft(
  address?: OrderGiglInitialAddress
): Partial<OrderGiglReceiver> {
  const country = address?.country?.trim() || undefined;
  const countryCode = address?.countryCode?.trim().toUpperCase() || undefined;
  const latitude =
    typeof address?.latitude === 'number' && Number.isFinite(address.latitude)
      ? address.latitude
      : undefined;
  const longitude =
    typeof address?.longitude === 'number' && Number.isFinite(address.longitude)
      ? address.longitude
      : undefined;
  const hasCoordinates = latitude !== undefined && longitude !== undefined;
  return {
    ...(address?.address ? { address: address.address } : {}),
    ...(address?.city ? { city: address.city } : {}),
    ...(address?.state ? { state: address.state } : {}),
    ...(country ? { country } : {}),
    ...(countryCode ? { countryCode } : {}),
    ...(address?.phone ? { phone: address.phone } : {}),
    ...(hasCoordinates ? { latitude, longitude } : {}),
  };
}

export function getOrderGiglReceiverPin(draft: Partial<OrderGiglReceiver>) {
  const { latitude, longitude } = draft;
  const hasCoordinates =
    typeof latitude === 'number' &&
    Number.isFinite(latitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    typeof longitude === 'number' &&
    Number.isFinite(longitude) &&
    longitude >= -180 &&
    longitude <= 180;
  return hasCoordinates ? { latitude, longitude } : undefined;
}

export function toCompleteOrderGiglReceiver(
  draft: Partial<OrderGiglReceiver>
): OrderGiglReceiver | undefined {
  const pin = getOrderGiglReceiverPin(draft);
  const hasLocality = Boolean(draft.city?.trim() && draft.state?.trim());
  const phone = sanitizeDeliveryPhone(draft.phone ?? '');
  if (!draft.address?.trim() || !phone || (!hasLocality && !pin)) {
    return undefined;
  }
  return {
    address: draft.address,
    ...(draft.name ? { name: draft.name } : {}),
    ...(draft.city ? { city: draft.city } : {}),
    ...(draft.state ? { state: draft.state } : {}),
    ...(draft.country ? { country: draft.country } : {}),
    ...(draft.countryCode ? { countryCode: draft.countryCode } : {}),
    ...(draft.postalCode?.trim()
      ? { postalCode: draft.postalCode.trim() }
      : {}),
    phone,
    ...pin,
  };
}

export function getOrderGiglAddressSaveError(
  draft: Partial<OrderGiglReceiver>,
  countryUnconfirmed = false
) {
  if (countryUnconfirmed) {
    return 'Select a shipping country or pick a place with a country to get a quote.';
  }
  if (toCompleteOrderGiglReceiver(draft)) return null;

  const missing = [
    !draft.address?.trim() && 'the street address',
    !sanitizeDeliveryPhone(draft.phone ?? '') && 'the recipient phone',
    !draft.city?.trim() && 'the city',
    !draft.state?.trim() && 'the state',
  ].find(Boolean);
  return `Enter ${missing} to get a quote.`;
}

export function isOrderGiglQuoteFresh(quote: OrderGiglQuote, now = Date.now()) {
  const expiry = new Date(quote.expiresAt).getTime();
  return Number.isFinite(expiry) && expiry - now > GIGL_CONFIRMATION_SAFETY_MS;
}
