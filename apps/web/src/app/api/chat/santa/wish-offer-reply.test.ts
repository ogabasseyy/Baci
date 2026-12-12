import { SANTA_WISH_OFFER_MEDIA_TYPE } from '@baci/shared/lib/santa-wish-offer';
import { describe, expect, it } from 'vitest';
import { SANTA_NO_DEAL_REPLY } from '@/ai/chat-santa-offers';
import type { ChatSantaOffer } from '@/schemas/chat-santa-offer';
import { buildSantaWishOfferReply } from './wish-offer-reply';

const issue = async (offers: ChatSantaOffer[]) =>
  offers.map((offer) => ({
    ...offer,
    santaOfferId: 'a87f3602-64f2-4840-8977-b0ca004c21b5',
    expiresAt: '2026-12-26T00:00:00.000Z',
  }));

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
    'I can do N95000 for you!',
    'Sure, N95,000 works!',
    'Sure, NGN95000 works!',
    'How about USD500?',
    'I can give you the phone for ninety thousand.',
    'How about two hundred thousand?',
    'Xiaomi 14 for 950?',
    'I can do nine hundred and fifty.',
    'Nine hundred and fifty.',
    'How about five hundred?',
    'I can do ninety-five.',
    'Maybe eighty five?',
    'Would you take fifty?',
    'My final would be nine hundred today.',
    'Price is twelve.',
    'I can take two percent off that one.',
    'Santa can knock a fifth off.',
    'How about a quarter off?',
    'I can slash the price for you.',
  ])('does not surface the unverified short proposal %s', async (reply) => {
    const result = await buildSantaWishOfferReply(
      { reply, offers: [], dropped: false },
      SANTA_WISH_OFFER_MEDIA_TYPE,
      issue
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
    'Ho ho ho! We carry the Xiaomi 14 and Tecno Camon 30 — tell me your budget!',
    'Offers stay valid for 24 hours!',
    'Looking at the Redmi Note 13 or Infinix Hot 40?',
    'It has a 5000 mAh battery and 120 Hz display.',
    'Maybe two devices?',
    'Offers stay valid for twenty-four hours!',
    'Tell me which one you prefer.',
    'How about that one?',
  ])('keeps the non-price follow-up %s', async (reply) => {
    const result = await buildSantaWishOfferReply(
      { reply, offers: [], dropped: false },
      SANTA_WISH_OFFER_MEDIA_TYPE,
      issue
    );

    expect(result.reply).toBe(reply);
  });

  it.each([
    [98500, '₦98,500.'],
    [98500.5, '₦98,500.50.'],
  ])('formats the checked price %s with matching cart precision', async (grantedPrice, formatted) => {
    const result = await buildSantaWishOfferReply(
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
      issue
    );

    expect(result.reply).toBe(`Santa's price for Phone is ${formatted}`);
    const { offers } = JSON.parse(result.body);
    expect(offers[0].grantedPrice).toBe(grantedPrice);
    expect(offers[0].expiresAt).toBe('2026-12-26T00:00:00.000Z');
  });
});
