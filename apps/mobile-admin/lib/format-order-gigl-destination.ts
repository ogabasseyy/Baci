import { COUNTRIES } from '@/constants/countries';
import { hasConflictingOrderGiglCountry } from './has-conflicting-order-gigl-country';
import type { OrderGiglReceiver } from './order-gigl-shipping';

function normalizeAddressPhrase(value: string) {
  return value
    .toLowerCase()
    .replace(/[,\s]+/g, ' ')
    .trim();
}

function endsWithLocality(street: string, locality: string) {
  return Boolean(
    locality && (street === locality || street.endsWith(` ${locality}`))
  );
}

function resolveCountryLabel(draft: Partial<OrderGiglReceiver>) {
  const country = draft.country?.trim() ?? '';
  const countryCode = draft.countryCode?.trim().toUpperCase() ?? '';
  if (!country && !countryCode) return undefined;
  if (hasConflictingOrderGiglCountry(draft)) {
    return `${country} (${countryCode})`;
  }
  if (country) return country;
  return (
    COUNTRIES.find((item) => item.code === countryCode)?.name ?? countryCode
  );
}

export function formatOrderGiglDestination(draft: Partial<OrderGiglReceiver>) {
  const address = draft.address?.trim() ?? '';
  const city = draft.city?.trim() ?? '';
  const state = draft.state?.trim() ?? '';
  const streetPhrase = normalizeAddressPhrase(address);
  const cityPhrase = normalizeAddressPhrase(city);
  const statePhrase = normalizeAddressPhrase(state);
  const hasTrailingState = endsWithLocality(streetPhrase, statePhrase);
  const streetBeforeState = hasTrailingState
    ? streetPhrase.slice(0, -statePhrase.length).trim()
    : streetPhrase;

  const collapsed = [
    address,
    cityPhrase !== statePhrase &&
      !endsWithLocality(streetBeforeState, cityPhrase) &&
      city,
    !hasTrailingState && state,
  ]
    .filter(Boolean)
    .join(', ');

  const postalCode = draft.postalCode?.trim() || undefined;
  const countryLabel = resolveCountryLabel(draft);
  const expanded = [address, city, state, postalCode, countryLabel]
    .filter(Boolean)
    .join(', ');

  return { collapsed, expanded };
}
