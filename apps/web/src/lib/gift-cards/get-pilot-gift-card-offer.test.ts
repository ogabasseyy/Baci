import { expect, it } from 'vitest';
import {
  getPilotGiftCardOffer,
  PILOT_PRODUCT_ID,
} from './get-pilot-gift-card-offer';

it('returns only the approved PlayStation offers and their SKU-specific limits', () => {
  expect(getPilotGiftCardOffer(PILOT_PRODUCT_ID)).toEqual({
    usdCents: 1027,
    denomination: 10,
    minKobo: 1_000_000,
    maxKobo: 3_000_000,
  });
  expect(getPilotGiftCardOffer('3633')).toEqual({
    usdCents: 442,
    denomination: 4,
    minKobo: 300_000,
    maxKobo: 999_999,
  });
  expect(getPilotGiftCardOffer('3007')).toBeUndefined();
});
