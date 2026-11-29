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
});
