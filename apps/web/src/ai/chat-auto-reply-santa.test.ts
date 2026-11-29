import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  text: vi.fn(),
  prompt: vi.fn(),
  verify: vi.fn(),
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
};

beforeEach(() => {
  vi.clearAllMocks();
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
      reply: 'Deal!',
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
      historyComplete: true,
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

  it('bugfix: never sends Santa words that type a price; an elf takes it', async () => {
    mocks.verify.mockResolvedValue({
      reply: 'Deal at ₦50,000!',
      offers: [offer],
      dropped: false,
    });
    const result = await answerSantaWish(input);
    expect(result.reply).toBe(SANTA_ELF_HANDOVER_REPLY);
    expect(result.offers).toEqual([]);
    expect(result.handover?.checkedPrice).toBe(90000);
  });

  it('fails fast when the shared deadline is already exhausted', async () => {
    await expect(
      answerSantaWish({ ...input, deadlineMs: Date.now() - 100 })
    ).rejects.toThrow('Santa wish deadline exceeded');
    expect(mocks.text).not.toHaveBeenCalled();
  });

  it('lets a model failure reach the caller, which falls back', async () => {
    mocks.text.mockRejectedValue(new Error('all providers failed'));
    await expect(answerSantaWish(input)).rejects.toThrow();
  });
});
