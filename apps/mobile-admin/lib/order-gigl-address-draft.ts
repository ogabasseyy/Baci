import { normalizeStreetAddressForComparison } from './normalize-street-address';
import type {
  OrderGiglMissingField,
  OrderGiglReceiver,
  OrderGiglSelectedPlace,
} from './order-gigl-shipping';

export type OrderGiglEditableField = OrderGiglMissingField | 'postalCode';

const PIN_FIELDS: readonly OrderGiglEditableField[] = [
  'address',
  'city',
  'state',
];

type Draft = Partial<OrderGiglReceiver>;
export type DraftEdit = (draft: Draft) => Draft;

// Editing the street, city or state by hand invalidates the old pin.
export function applyAddressField(
  draft: Draft,
  field: OrderGiglEditableField,
  value: string
): Draft {
  if (!PIN_FIELDS.includes(field)) return { ...draft, [field]: value };
  if (
    field === 'address' &&
    normalizeStreetAddressForComparison(draft.address ?? '') ===
      normalizeStreetAddressForComparison(value)
  ) {
    return { ...draft, address: value };
  }
  const {
    latitude: _lat,
    longitude: _lng,
    postalCode: _postalCode,
    ...rest
  } = draft;
  if (field === 'address') {
    return { ...rest, address: value, city: '', state: '' };
  }
  return { ...rest, [field]: value };
}

// A picked place replaces address, city, state and pin together while preserving
// existing country metadata unless the picked place supplies its own.
export function applySelectedPlace(
  draft: Draft,
  place: OrderGiglSelectedPlace
): Draft {
  const replacesCountry = 'country' in place || 'countryCode' in place;
  const {
    latitude: _lat,
    longitude: _lng,
    postalCode: _postalCode,
    country: _country,
    countryCode: _countryCode,
    ...restWithoutCountry
  } = draft;
  const rest = replacesCountry
    ? restWithoutCountry
    : {
        ...restWithoutCountry,
        ...(draft.country ? { country: draft.country } : {}),
        ...(draft.countryCode ? { countryCode: draft.countryCode } : {}),
      };
  const hasPin =
    Number.isFinite(place.latitude) &&
    Number.isFinite(place.longitude) &&
    Math.abs(place.latitude as number) <= 90 &&
    Math.abs(place.longitude as number) <= 180;
  return {
    ...rest,
    address: place.address,
    city: place.city,
    state: place.state,
    ...(place.country?.trim() ? { country: place.country.trim() } : {}),
    ...(place.countryCode?.trim()
      ? { countryCode: place.countryCode.trim().toUpperCase() }
      : {}),
    ...(place.postalCode?.trim()
      ? { postalCode: place.postalCode.trim() }
      : {}),
    ...(place.name?.trim() ? { name: place.name.trim() } : {}),
    ...(place.phone?.trim() ? { phone: place.phone.trim() } : {}),
    ...(hasPin ? { latitude: place.latitude, longitude: place.longitude } : {}),
  };
}
