import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { CHAT_AUTO_REPLY_MAX_LENGTH } from '@/schemas/chat-auto-reply';
import { santaWishOutcome } from './chat-santa-wish-outcome';

const offer = {
  productId: 'p-1',
  slug: 'demo-phone-x',
  name: 'Demo Phone X',
  catalogPrice: 100000,
  grantedPrice: 98000,
  currency: 'NGN',
};
const base = { reply: 'x', confidence: 0.9, needsHuman: false };

describe('santaWishOutcome', () => {
  it('states Santa’s price and offers a product card to add from', () => {
    const outcome = santaWishOutcome(
      base,
      {
        reply: 'Ho ho ho, deal!',
        offers: [offer],
      },
      'ogabassey'
    );
    expect(outcome.reply.reply).toContain('Ho ho ho, deal!');
    expect(outcome.reply.reply).toContain(
      "Santa's price for Demo Phone X: ₦98,000 (usual ₦100,000)."
    );
    expect(outcome.reply.reply).toContain('Add to cart within 24 hours');
    expect(outcome.reply.reply).toContain("isn't already in your cart");
    expect(outcome.santaOffers).toEqual([offer]);
    expect(outcome.cards).toEqual([
      {
        name: 'Demo Phone X',
        slug: 'demo-phone-x',
        currency: 'NGN',
        storeSlug: 'ogabassey',
      },
    ]);
  });

  it('leaves a reply with no offers unchanged and adds no card', () => {
    const outcome = santaWishOutcome(
      base,
      {
        reply: 'I cannot approve that price',
        offers: [],
      },
      'ogabassey'
    );
    expect(outcome.reply.reply).toBe('I cannot approve that price');
    expect(outcome.santaOffers).toEqual([]);
    expect(outcome.cards).toBeUndefined();
  });

  it('shows a card but promises no price when there is no discount', () => {
    const outcome = santaWishOutcome(
      base,
      {
        reply: 'Here it is',
        offers: [{ ...offer, grantedPrice: 100000 }],
      },
      'ogabassey'
    );
    expect(outcome.reply.reply).not.toContain("Santa's price");
    expect(outcome.cards).toHaveLength(1);
  });

  it('shows one card and the best price when a product is granted twice', () => {
    const outcome = santaWishOutcome(
      base,
      {
        reply: 'Deal',
        offers: [{ ...offer, grantedPrice: 99000 }, offer],
      },
      'ogabassey'
    );
    expect(outcome.cards).toHaveLength(1);
    expect(outcome.reply.reply.match(/Santa's price for Demo/g)).toHaveLength(
      1
    );
    expect(outcome.reply.reply).toContain('₦98,000');
    expect(outcome.reply.reply).not.toContain('₦99,000');
  });

  it('keeps the price lines when Santa’s own words are very long', () => {
    const outcome = santaWishOutcome(
      base,
      {
        reply: 'ho '.repeat(CHAT_AUTO_REPLY_MAX_LENGTH),
        offers: [offer],
      },
      'ogabassey'
    );
    expect(outcome.reply.reply.length).toBeLessThanOrEqual(
      CHAT_AUTO_REPLY_MAX_LENGTH
    );
    expect(outcome.reply.reply).toContain('₦98,000');
  });
});
