import {
  needsOrderGiglCountryConfirmation,
  ORDER_GIGL_COUNTRY_ERROR,
} from './order-gigl-country-confirmation';
import type { OrderGiglReceiver } from './order-gigl-shipping';
import { toCompleteOrderGiglReceiver } from './order-gigl-shipping-state';
import { sanitizeDeliveryPhone } from './sanitize';

export function getOrderGiglAddressSaveError(
  draft: Partial<OrderGiglReceiver>,
  countryUnconfirmed = false
) {
  if (needsOrderGiglCountryConfirmation(draft, countryUnconfirmed)) {
    return ORDER_GIGL_COUNTRY_ERROR;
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
