import type { OrderGiglReceiver } from './order-gigl-shipping';

export interface OrderGiglSelectedCountry {
  code?: string;
  name: string;
}

// Selecting a country clears stale coordinates and synchronizes country metadata.
export function applyAddressCountry(
  draft: Partial<OrderGiglReceiver>,
  selection: OrderGiglSelectedCountry
): Partial<OrderGiglReceiver> {
  const name = selection.name.trim();
  const code = selection.code?.trim().toUpperCase() ?? '';
  if (
    (draft.country ?? '').trim().toLowerCase() === name.toLowerCase() &&
    (draft.countryCode ?? '').trim().toUpperCase() === code
  ) {
    return draft;
  }
  const {
    latitude: _lat,
    longitude: _lng,
    postalCode: _postalCode,
    country: _country,
    countryCode: _countryCode,
    ...rest
  } = draft;
  return {
    ...rest,
    ...(name ? { country: name } : {}),
    ...(code ? { countryCode: code } : {}),
  };
}
