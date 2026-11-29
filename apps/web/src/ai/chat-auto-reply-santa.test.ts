import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  text: vi.fn(),
  prompt: vi.fn(),
  verify: vi.fn(),
  products: vi.fn(),
}));
vi.mock('@/ai/santa-data', () => ({
  getCachedSantaProductList: mocks.products,
}));
vi.mock('@/ai/generate-text-with-chain', () => ({
  generateTextWithChain: mocks.text,
}));
vi.mock('@/ai/santa-system-instruction', () => ({
  generateSantaPrompt: mocks.prompt,
  SANTA_CATALOG_TIMEOUT_MS: 4000,
}));
vi.mock('@/ai/chat-santa-offers', () => ({
  verifySantaAnswer: mocks.verify,
  SANTA_NO_DEAL_REPLY: 'NO DEAL',
  SANTA_GRANTED_FALLBACK_TEXT: 'Granted.',
}));

import { answerSantaWish } from './chat-auto-reply-santa';
import { SANTA_ELF_HANDOVER_REPLY } from './santa-wish-handover';

const tenant = {
  agenticCheckoutEnabled: false,
  businessName: 'Demo Store',
  currencyCode: 'NGN',
  merchantId: '11111111-1111-4111-8111-111111111111',
  merchantSlug: 'demo',
  priceNegotiationEnabled: true,
};
const offer = {
  productId: 'p-1',
  slug: 's',
  name: 'Demo Phone X',
  catalogPrice: 100000,
  grantedPrice: 90000,
  currency: 'NGN',
};
const input = {
  tenant,
  conversationId: 7,
  question: 'I wish for Demo Phone X at 90000',
  history: [{ role: 'user' as const, content: 'hi' }],
  santaContext: { complete: true },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.products.mockResolvedValue([{ name: 'Demo Phone X' }]);
  mocks.prompt.mockResolvedValue('SANTA SYSTEM');
  mocks.text.mockResolvedValue({ text: 'raw', providerName: 'x' });
  mocks.verify.mockResolvedValue({
    reply: 'Deal!',
    offers: [offer],
    dropped: false,
  });
});

describe('answerSantaWish', () => {
  it('answers as Santa with the verified offer and bounded verification timeout', async () => {
    expect(await answerSantaWish(input)).toEqual({
      reply: 'Granted.',
      offers: [offer],
    });
    expect(mocks.text.mock.calls[0][0].system).toMatch(/^SANTA SYSTEM\n\n/);
    expect(mocks.verify.mock.calls[0][0].timeoutMs).toBeGreaterThanOrEqual(
      1000
    );
  });

  it('passes a dropped grant to an elf', async () => {
    mocks.verify.mockResolvedValue({
      reply: 'NO DEAL',
      offers: [],
      dropped: true,
    });
    expect(await answerSantaWish(input)).toMatchObject({
      reply: SANTA_ELF_HANDOVER_REPLY,
      offers: [],
      handover: { reason: expect.stringMatching(/would not honour/) },
    });
  });

  it('bugfix: sends an elf when the caller read no whole chat', async () => {
    mocks.verify.mockResolvedValue({ reply: 'x', offers: [], dropped: false });
    const result = await answerSantaWish({
      ...input,
      santaContext: undefined,
    });
    expect(result.reply).toBe(SANTA_ELF_HANDOVER_REPLY);
  });

  it('judges money across the shopper turns it was given', async () => {
    mocks.verify.mockResolvedValue({
      reply: 'Merry Christmas!',
      offers: [],
      dropped: false,
    });
    const result = await answerSantaWish({
      ...input,
      question: 'yes',
      history: [{ role: 'user' as const, content: 'I can pay 50k' }],
    });
    expect(result.reply).toBe(SANTA_ELF_HANDOVER_REPLY);
  });

  it('gives Santa the chat rules for sharing wishes, the naughty list and money', async () => {
    await answerSantaWish(input);
    const system: string = mocks.text.mock.calls[0][0].system;
    expect(system).toContain('Sharing wishes');
    expect(system).toContain('never write an ACTION line');
    expect(system).toContain('naughty list');
    expect(system).toContain('Never type money');
    expect(system).toContain('Never tell the customer the lowest price');
    expect(system).toContain('the store passes the wish to an elf by itself');
    expect(system).toContain('Do not talk about payment plans');
  });

  it('passes an ASK_TEAM line to an elf', async () => {
    mocks.verify.mockResolvedValue({
      reply: 'Asking the elves',
      offers: [],
      dropped: false,
      askedTeam: true,
      productHint: 'Demo Phone X',
    });
    expect(await answerSantaWish(input)).toMatchObject({
      reply: SANTA_ELF_HANDOVER_REPLY,
      offers: [],
      handover: { productName: 'Demo Phone X' },
    });
  });

  it('bugfix: never sends Santa words that type a price beside the offer', async () => {
    mocks.verify.mockResolvedValue({
      reply: 'Deal at ₦50,000!',
      offers: [offer],
      dropped: false,
    });
    expect(await answerSantaWish(input)).toEqual({
      reply: 'Granted.',
      offers: [offer],
    });
  });

  it('fails fast when the shared deadline is already exhausted', async () => {
    await expect(
      answerSantaWish({ ...input, deadlineMs: Date.now() - 100 })
    ).rejects.toThrow('Santa wish deadline exceeded');
    expect(mocks.text).not.toHaveBeenCalled();
  });

  it('bugfix: names the product on a money handover with no directive', async () => {
    mocks.verify.mockResolvedValue({
      reply: 'That is a naughty list offer.',
      offers: [],
      dropped: false,
    });
    const result = await answerSantaWish({
      ...input,
      question: '70k for Demo Phone X',
    });
    expect(result.handover).toMatchObject({
      productName: 'Demo Phone X',
      shopperOffer: 70000,
    });
  });

  it('still hands over, without a product, when the list cannot be read', async () => {
    mocks.products.mockRejectedValue(new Error('down'));
    mocks.verify.mockResolvedValue({ reply: 'x', offers: [], dropped: false });
    const result = await answerSantaWish({
      ...input,
      question: '70k for Demo Phone X',
    });
    expect(result.reply).toBe(SANTA_ELF_HANDOVER_REPLY);
    expect(result.handover?.productName).toBeUndefined();
  });

  it('never waits for the product list past the caller deadline', async () => {
    vi.useFakeTimers();
    try {
      mocks.products.mockReturnValue(new Promise(() => {}));
      mocks.verify.mockResolvedValue({
        reply: 'x',
        offers: [],
        dropped: false,
      });
      const done = vi.fn();
      void answerSantaWish({ ...input, deadlineMs: Date.now() + 1_100 }).then(
        done
      );
      await vi.advanceTimersByTimeAsync(1_150);
      expect(done).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets a model failure reach the caller, which falls back', async () => {
    mocks.text.mockRejectedValue(new Error('all providers failed'));
    await expect(answerSantaWish(input)).rejects.toThrow();
  });
});
