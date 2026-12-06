import { getLocationStateAliasCandidates, NIGERIAN_STATES } from '@baci/shared';
import type { OrderGiglReceiver } from './order-gigl-shipping';
import {
  sanitizeAddress,
  sanitizeCustomerName,
  sanitizePhone,
  sanitizeText,
} from './sanitize';

export interface OrderGiglStoredAddressSource {
  customer_name?: string | null;
  customer_phone?: string | null;
  selected_quote_id?: string | null;
  shipment_id?: string | null;
  shipping_address?: unknown;
  shipping_funding_source?: string | null;
  tracking_number?: string | null;
}

export function canEditOrderGiglAddress(order?: OrderGiglStoredAddressSource) {
  return Boolean(
    order &&
      !order.shipment_id &&
      !order.tracking_number &&
      order.shipping_funding_source !== 'customer_checkout' &&
      (!order.selected_quote_id ||
        order.shipping_funding_source === 'merchant_wallet')
  );
}

export type OrderGiglAddressSavePlan =
  | { kind: 'unchanged' }
  | { kind: 'locked' }
  | { kind: 'save'; shippingAddress: Record<string, unknown> };

type ReceiverTextField = 'address' | 'city' | 'phone' | 'state';

const SANITIZERS: Record<ReceiverTextField, (value: string) => string> = {
  address: sanitizeAddress,
  city: (value) => sanitizeText(value, 100),
  phone: sanitizePhone,
  state: (value) => sanitizeText(value, 100),
};

function trimmed(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

export function hasExplicitForeignCountry(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return [record.country, record.countryCode, record.country_code].some(
    (entry) => {
      const normalized = trimmed(entry).toLowerCase();
      return (
        Boolean(normalized) && !['ng', 'nga', 'nigeria'].includes(normalized)
      );
    }
  );
}

export function isNigerianState(state: unknown) {
  const normalized = trimmed(state);
  if (!normalized) return false;
  const aliases = getLocationStateAliasCandidates(normalized).map((value) =>
    value.toLowerCase()
  );
  return NIGERIAN_STATES.some(
    ({ code, name }) =>
      aliases.includes(code.toLowerCase()) ||
      aliases.includes(name.toLowerCase())
  );
}

function coordinate(value: unknown, limit: number) {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value)
        : Number.NaN;
  return Number.isFinite(parsed) && Math.abs(parsed) <= limit
    ? parsed
    : undefined;
}

/**
 * bind_admin_gigl_quote refuses a receiver that differs from the order's
 * stored shipping_address (stale_order_quote_inputs). Address details typed in
 * the GIG panel, the customer_phone fallback for a blank stored phone, and the
 * server's customer_name fallback for a missing stored name all differ, so
 * they must be saved to the order before the bound quote is requested.
 */
export function planOrderGiglAddressSave(
  order: OrderGiglStoredAddressSource,
  receiver: OrderGiglReceiver
): OrderGiglAddressSavePlan {
  const raw = order.shipping_address;
  // A legacy string address reads as empty on the server, so it is replaced.
  const stored: Record<string, unknown> =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? { ...(raw as Record<string, unknown>) }
      : {};
  const next: Record<string, unknown> = { ...stored };
  let changed = false;
  for (const field of Object.keys(SANITIZERS) as ReceiverTextField[]) {
    const value = receiver[field];
    // Omitted receiver fields keep the stored value, as the server merge does.
    if (value === undefined || trimmed(value) === trimmed(stored[field])) {
      continue;
    }
    next[field] = SANITIZERS[field](value);
    changed = true;
  }
  const recipientName = sanitizeCustomerName(receiver.name ?? '');
  const missingName =
    stored.name == null ||
    (typeof stored.name === 'string' && !stored.name.trim());
  const name =
    recipientName || (missingName ? trimmed(order.customer_name) : '');
  if (name && name !== trimmed(stored.name)) {
    next.name = name;
    changed = true;
  }
  const country = sanitizeText(receiver.country ?? '', 100);
  if (country && country !== trimmed(stored.country)) {
    next.country = country;
    changed = true;
  }
  const storedCountryCode = trimmed(
    stored.countryCode ?? stored.country_code
  ).toUpperCase();
  const nextCountryCode = sanitizeText(
    receiver.countryCode ?? '',
    10
  ).toUpperCase();
  if (
    nextCountryCode &&
    (nextCountryCode !== storedCountryCode || 'country_code' in next)
  ) {
    next.countryCode = nextCountryCode;
    delete next.country_code;
    if (!country && nextCountryCode !== storedCountryCode) delete next.country;
    changed = true;
  }
  const destinationChanged = (['address', 'city', 'state'] as const).some(
    (field) => trimmed(next[field]) !== trimmed(stored[field])
  );
  // Only clear stale foreign country metadata when staff explicitly edits
  // state to a Nigerian state (preserve it when only street/city changes).
  const stateChanged = trimmed(next.state) !== trimmed(stored.state);
  if (
    !country &&
    !nextCountryCode &&
    stateChanged &&
    hasExplicitForeignCountry(stored) &&
    isNigerianState(next.state)
  ) {
    delete next.country;
    delete next.countryCode;
    delete next.country_code;
    changed = true;
  }
  const { latitude, longitude } = receiver;
  if (latitude !== undefined && longitude !== undefined) {
    if (
      coordinate(stored.latitude, 90) !== latitude ||
      coordinate(stored.longitude, 180) !== longitude
    ) {
      next.latitude = latitude;
      next.longitude = longitude;
      changed = true;
    }
  } else if (destinationChanged) {
    // The old map pin cannot describe an edited destination.
    delete next.latitude;
    delete next.longitude;
  }
  if (!changed) return { kind: 'unchanged' };
  // The order PATCH clears a wallet quote when changing its destination.
  // The server also guards against changes while a booking charge is active.
  if (!canEditOrderGiglAddress(order)) return { kind: 'locked' };
  return { kind: 'save', shippingAddress: next };
}
