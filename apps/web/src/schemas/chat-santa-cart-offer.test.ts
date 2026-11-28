import { describe, expect, it } from 'vitest';
import { chatSantaCartOfferSchema } from './chat-santa-cart-offer';

const offer = { productId: 'p-1', grantedPrice: 98000, cartVersion: 13 };

describe('chatSantaCartOfferSchema', () => {
  it('accepts a verified offer', () => {
    expect(chatSantaCartOfferSchema.parse(offer)).toEqual(offer);
  });

  it.each([
    ['no product', { ...offer, productId: '' }],
    ['a free item', { ...offer, grantedPrice: 0 }],
    ['a non-number price', { ...offer, grantedPrice: '98000' }],
    ['a fractional cart version', { ...offer, cartVersion: 1.5 }],
    ['nothing', undefined],
  ])('rejects %s', (_name, value) => {
    expect(chatSantaCartOfferSchema.safeParse(value).success).toBe(false);
  });
});
