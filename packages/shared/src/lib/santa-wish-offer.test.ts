import { expect, it } from 'vitest';
import * as schemas from '../schemas/santa-wish-offer';
import * as contract from './santa-wish-offer';

it('keeps the storefront offer contract available from the public library path', () => {
  expect(contract.checkedSantaOfferSchema).toBe(
    schemas.checkedSantaOfferSchema
  );
  expect(contract.santaWishOfferReplySchema).toBe(
    schemas.santaWishOfferReplySchema
  );
  expect(contract.SANTA_OFFER_LIFETIME_MS).toBe(86_400_000);
  expect(contract.SANTA_WISH_OFFER_MEDIA_TYPE).toBe(
    'application/vnd.baci.santa-offer+json'
  );
});
