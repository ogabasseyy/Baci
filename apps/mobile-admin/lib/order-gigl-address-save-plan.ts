import {
  canEditOrderGiglAddress,
  type OrderGiglStoredAddressSource,
} from './can-edit-order-gigl-address';
import { hasExplicitForeignCountry } from './has-explicit-foreign-country';
import { isNigerianState } from './is-nigerian-state';
import type { OrderGiglReceiver } from './order-gigl-shipping';
import {
  sanitizeAddress,
  sanitizeCustomerName,
  sanitizePhone,
  sanitizeText,
} from './sanitize';

export type { OrderGiglStoredAddressSource } from './can-edit-order-gigl-address';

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

function isExplicitNigeriaCountryPair(
  country: string,
  countryCode: string
): boolean {
  const normalizedCountry = country.trim().toLowerCase();
  const normalizedCode = countryCode.trim().toUpperCase();
  if (!normalizedCountry && !normalizedCode) return false;
  if (
    normalizedCountry &&
    normalizedCountry !== 'nigeria' &&
    normalizedCountry !== 'ng' &&
    normalizedCountry !== 'nga'
  ) {
    return false;
  }
  if (normalizedCode && normalizedCode !== 'NG' && normalizedCode !== 'NGA') {
    return false;
  }
  return true;
}

function didCountryChange(
  storedCountry: string,
  storedCountryCode: string,
  storedState: unknown,
  nextCountry: string,
  nextCountryCode: string
): boolean {
  const hadCountry = Boolean(storedCountry || storedCountryCode);
  const hasCountry = Boolean(nextCountry || nextCountryCode);
  if (!hadCountry && !hasCountry) return false;
  const storedIsNigeria =
    isExplicitNigeriaCountryPair(storedCountry, storedCountryCode) ||
    (!hadCountry && isNigerianState(storedState));
  const nextIsNigeria = isExplicitNigeriaCountryPair(
    nextCountry,
    nextCountryCode
  );
  if (storedIsNigeria && nextIsNigeria) return false;
  return (
    nextCountry.toLowerCase() !== storedCountry.toLowerCase() ||
    nextCountryCode !== storedCountryCode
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
  const storedCountry = trimmed(stored.country);
  const country = sanitizeText(receiver.country ?? '', 100);
  if (country && country !== storedCountry) {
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
  if (country && country !== storedCountry && !nextCountryCode) {
    delete next.countryCode;
    delete next.country_code;
    changed = true;
  }
  if (
    nextCountryCode &&
    (nextCountryCode !== storedCountryCode || 'country_code' in next)
  ) {
    next.countryCode = nextCountryCode;
    delete next.country_code;
    if (!country && nextCountryCode !== storedCountryCode) delete next.country;
    changed = true;
  }
  const storedStreet =
    trimmed(stored.address) ||
    trimmed(stored.street) ||
    trimmed(stored.address_line1);
  const destinationChanged =
    trimmed(next.address) !== storedStreet ||
    trimmed(next.city) !== trimmed(stored.city) ||
    trimmed(next.state) !== trimmed(stored.state);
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
  const nextCountry = trimmed(next.country);
  const nextCode = trimmed(next.countryCode ?? next.country_code).toUpperCase();
  const countryChanged = didCountryChange(
    storedCountry,
    storedCountryCode,
    stored.state,
    nextCountry,
    nextCode
  );
  const storedPostalCode = trimmed(stored.postalCode ?? stored.postal_code);
  const hasExplicitPostalCode = receiver.postalCode !== undefined;
  const nextPostalCode = sanitizeText(receiver.postalCode ?? '', 30);
  if (nextPostalCode) {
    if (nextPostalCode !== storedPostalCode || 'postal_code' in next) {
      next.postalCode = nextPostalCode;
      delete next.postal_code;
      changed = true;
    }
  } else if (hasExplicitPostalCode || destinationChanged || countryChanged) {
    if ('postalCode' in next) {
      delete next.postalCode;
      changed = true;
    }
    if ('postal_code' in next) {
      delete next.postal_code;
      changed = true;
    }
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
  } else if (destinationChanged || countryChanged) {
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
