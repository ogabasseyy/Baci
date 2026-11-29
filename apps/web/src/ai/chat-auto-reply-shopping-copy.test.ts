import { describe, expect, it } from 'vitest';
import { resolveShoppingReply } from './chat-auto-reply-shopping-copy';

describe('resolveShoppingReply', () => {
  it('preserves a warm, polite AI reply instead of swallowing it', () => {
    expect(
      resolveShoppingReply({
        aiReply:
          'Hello! Welcome to Ogabassey. Here is the iPhone 11 — tap Options below to pick your preferred storage and condition.',
        kind: 'choose_options',
        isFirstTurn: true,
        productName: 'iPhone 11',
      })
    ).toBe(
      'Hello! Welcome to Ogabassey. Here is the iPhone 11 — tap Options below to pick your preferred storage and condition.'
    );
  });

  it('uses a warm greeting fallback on the first turn when the AI reply is empty', () => {
    expect(
      resolveShoppingReply({
        aiReply: '   ',
        kind: 'choose_options',
        isFirstTurn: true,
        productName: 'iPhone 11',
      })
    ).toContain('Hello! Welcome — here is the iPhone 11.');
  });

  it('replaces a false cart-added claim when no cartAction was issued', () => {
    expect(
      resolveShoppingReply({
        aiReply: "I've added the iPhone 11 to your cart!",
        kind: 'choose_options',
        isFirstTurn: false,
        productName: 'iPhone 11',
      })
    ).toBe(
      'here is the iPhone 11. Please pick your preferred option below, then tap Add to cart or let me know which one you’d like.'
    );
  });

  it('replaces a false cart-added claim even when emitting a cartAction', () => {
    expect(
      resolveShoppingReply({
        aiReply: 'I’ve added the iPhone 11 to your cart!',
        kind: 'cart_action',
        isFirstTurn: false,
        productName: 'iPhone 11',
      })
    ).toBe(
      'I’ve pulled up the iPhone 11 for you — feel free to adjust any option below or head to checkout when you’re ready.'
    );
  });

  it('replaces storefront-only replies that direct the shopper to an Options control', () => {
    expect(
      resolveShoppingReply({
        aiReply:
          'Hello! Welcome — here is the iPhone 11. Tap Options below to pick your preferred condition.',
        kind: 'storefront_only',
        isFirstTurn: true,
        productName: 'iPhone 11',
      })
    ).toBe(
      'Hello! Welcome — here is the iPhone 11. Open the product below to pick your preferred option.'
    );

    expect(
      resolveShoppingReply({
        aiReply:
          'Here is the iPhone 11. Price and stock for a specific combination must be checked in Options.',
        kind: 'storefront_only',
        isFirstTurn: false,
        productName: 'iPhone 11',
      })
    ).toBe(
      'here is the iPhone 11. Open the product below to pick your preferred option.'
    );
  });

  it('preserves storefront-only replies that do not point at an Options control', () => {
    expect(
      resolveShoppingReply({
        aiReply:
          'Hello! Welcome — here is the iPhone 11. Open the product below to compare available storage options.',
        kind: 'storefront_only',
        isFirstTurn: true,
        productName: 'iPhone 11',
      })
    ).toBe(
      'Hello! Welcome — here is the iPhone 11. Open the product below to compare available storage options.'
    );
  });

  it('uses action-specific fallback when forceFallback is true', () => {
    expect(
      resolveShoppingReply({
        aiReply: "I couldn't find that item in our current catalog.",
        kind: 'choose_options',
        isFirstTurn: true,
        productName: 'iPhone 15',
        forceFallback: true,
      })
    ).toBe(
      'Hello! Welcome — here is the iPhone 15. Please pick your preferred option below, then tap Add to cart or let me know which one you’d like.'
    );
  });
});
