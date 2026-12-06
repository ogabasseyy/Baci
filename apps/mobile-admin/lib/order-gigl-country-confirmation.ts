import { hasConflictingOrderGiglCountry } from './has-conflicting-order-gigl-country';
import { isNigerianState } from './is-nigerian-state';

const COUNTRY_CONFIRMATION_ERROR =
  'Select a shipping country or pick a place with a country to get a quote.';

function trimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export interface OrderGiglCountryFields {
  country?: string | null;
  countryCode?: string | null;
  state?: string | null;
}

export function getOrderGiglCountryError(
  address?: OrderGiglCountryFields,
  countryUnconfirmed = false
): string | null {
  if (countryUnconfirmed || hasConflictingOrderGiglCountry(address)) {
    return COUNTRY_CONFIRMATION_ERROR;
  }
  const country = trimmedString(address?.country);
  const countryCode = trimmedString(address?.countryCode);
  const state = trimmedString(address?.state);
  const missingCountry = !country && !countryCode;
  return missingCountry && state && !isNigerianState(state)
    ? COUNTRY_CONFIRMATION_ERROR
    : null;
}
