import { SANTA_WISH_OFFER_MEDIA_TYPE } from '@baci/shared/lib/santa-wish-offer';
import { describe, expect, it } from 'vitest';
import { SANTA_NO_DEAL_REPLY } from '@/ai/chat-santa-offers';
import { buildSantaWishOfferReply } from './wish-offer-reply';

const now = Date.parse('2026-12-25T00:00:00Z');

describe('buildSantaWishOfferReply', () => {
  it.each([
    'How about 950?',
    'Maybe 99.50?',
    'How about 950 if you collect today?',
    'Maybe 99.50 for that one?',
    'What about just 95 instead?',
    'Would you take 950?',
    'I can offer you 950.',
    'I can make that 99.50 for you.',
    'The iPhone 13 is available. My final would be 950 today.',
    'There are 2 phones available for ₦950.',
    '99.50',
  ])('does not surface the unverified short proposal %s', (reply) => {
    const result = buildSantaWishOfferReply(
      { reply, offers: [], dropped: false },
      SANTA_WISH_OFFER_MEDIA_TYPE,
      now
    );

    expect(result.reply).toBe(SANTA_NO_DEAL_REPLY);
  });

  it.each([
    'Would you like the iPhone 13 or iPhone 14?',
    'How about 128 GB?',
    'Maybe 2 devices?',
    'What about 25 December?',
    'Maybe 99.50 mm?',
    'How about 128 GB if you need more storage?',
    'Maybe 2 devices for a shared setup?',
    'Are you looking for 2 devices?',
    'Santa opens on December 25, 2026.',
    'What about 25 December if you can collect it?',
  ])('keeps the non-price follow-up %s', (reply) => {
    const result = buildSantaWishOfferReply(
      { reply, offers: [], dropped: false },
      SANTA_WISH_OFFER_MEDIA_TYPE,
      now
    );

    expect(result.reply).toBe(reply);
  });

  it.each([
    [98500, '₦98,500.'],
    [98500.5, '₦98,500.50.'],
  ])('formats the checked price %s with matching cart precision', (grantedPrice, formatted) => {
    const result = buildSantaWishOfferReply(
      {
        reply: 'Santa found a deal.',
        offers: [
          {
            productId: 'phone',
            slug: 'phone',
            name: 'Phone',
            catalogPrice: 100000,
            grantedPrice,
            currency: 'NGN',
          },
        ],
        dropped: false,
      },
      SANTA_WISH_OFFER_MEDIA_TYPE,
      now
    );

    expect(result.reply).toBe(`Santa's price for Phone is ${formatted}`);
    const { offers } = JSON.parse(result.body);
    expect(offers[0].grantedPrice).toBe(grantedPrice);
    expect(offers[0].expiresAt).toBe('2026-12-26T00:00:00.000Z');
  });
});
