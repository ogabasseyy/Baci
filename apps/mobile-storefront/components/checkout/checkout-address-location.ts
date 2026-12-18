import { resolveLocationStateLabel } from '@baci/shared/lib';
import { NIGERIA_STATES } from '@/components/addresses/constants';
import type { PlaceDetails } from '@/components/ui/AddressAutocomplete.types';

function stateLabel(value: string) {
  const label = resolveLocationStateLabel(value, NIGERIA_STATES);
  return NIGERIA_STATES.find((name) => name === label) ?? '';
}

function withoutPostcode(value: string) {
  return value.replace(/\s+\d{6}$/, '').trim();
}

// Manual input must explicitly end in a city and a recognized Nigerian state.
// Never treat a two-part street and state as a complete destination.
export function readCheckoutLocation(address: string, place?: PlaceDetails) {
  const parts = address.split(',').map((part) => part.trim());
  if (/^(nigeria|ng)$/i.test(parts.at(-1) ?? '')) parts.pop();
  const suffixState = stateLabel(withoutPostcode(parts.pop() ?? ''));
  const suffixCity = withoutPostcode(parts.pop() ?? '');
  const state = place?.state?.trim() ? stateLabel(place.state) : suffixState;
  const city =
    place?.city?.trim() ||
    place?.lga?.trim() ||
    (parts.some(Boolean) && suffixState === state ? suffixCity : '');
  if (!state || city.length < 2 || city.length > 100 || !/\p{L}/u.test(city)) {
    return { city: '', state: '' };
  }
  return { city, state };
}

export function formatCheckoutAddress(
  address: string,
  city: string,
  state: string,
  separator = ', '
) {
  const typed = readCheckoutLocation(address);
  if (
    typed.state &&
    typed.state === stateLabel(state) &&
    (typed.city.toLowerCase() === city.trim().toLowerCase() ||
      typed.state.toLowerCase() === city.trim().toLowerCase())
  ) {
    return address;
  }
  return [address, [city, state].filter(Boolean).join(', ')]
    .filter(Boolean)
    .join(separator);
}
