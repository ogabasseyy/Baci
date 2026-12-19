import { expect, it, vi } from 'vitest';
import { createChatAutoReplyBudget } from '@/ai/create-chat-auto-reply-budget';
import { catalogOnlyReply } from './catalog-only-reply';

const m = vi.hoisted(() => ({ tenant: vi.fn(), ask: vi.fn() }));
vi.mock('./catalog-tenant', () => ({ resolveCatalogTenant: m.tenant }));
vi.mock('./try-chatwoot-phone-shopping', () => ({
  tryChatwootPhoneShopping: m.ask,
}));
it('keeps secondary inbox cards bound to the store and refuses an unbound inbox', async () => {
  const input = {
    merchantId: 'merchant-b',
    conversationId: 42,
    question: 'How much?',
    history: [],
  };
  m.tenant
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ merchantSlug: 'shop-b' });
  expect(await catalogOnlyReply(input, createChatAutoReplyBudget())).toEqual({
    ok: false,
    reason: 'unavailable',
  });
  expect(m.ask).not.toHaveBeenCalled();
  m.ask.mockResolvedValue({ ok: true, cards: [{}] });
  expect(
    await catalogOnlyReply(input, createChatAutoReplyBudget())
  ).toMatchObject({ storeSlug: 'shop-b' });
  expect(m.ask).toHaveBeenCalledWith(
    expect.objectContaining({
      viewOnly: true,
      checkoutEnabled: false,
      conversationId: 42,
    })
  );
});

it('keeps a secondary inbox spending answer local until the receipt is checked', async () => {
  m.tenant.mockResolvedValueOnce({
    merchantSlug: 'second-store',
    currencyCode: 'GHS',
  });
  m.ask.mockResolvedValueOnce(null);
  const input = {
    merchantId: 'merchant-b',
    conversationId: 42,
    question: '1000000',
    history: [
      {
        role: 'assistant' as const,
        content: 'What can you spend?',
        shoppingState: {
          version: 1 as const,
          targets: [],
          budget: null,
          checkpoint: 'ek1.00000000-0000-4000-8000-000000000001',
        },
      },
    ],
  };
  await catalogOnlyReply(input, createChatAutoReplyBudget());
  expect(m.ask).toHaveBeenCalledWith(
    expect.objectContaining({
      channelAllowsInterpretation: false,
      question: '1000000',
      history: input.history,
    })
  );
});
