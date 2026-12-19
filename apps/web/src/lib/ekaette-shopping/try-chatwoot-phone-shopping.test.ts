import { expect, it, vi } from 'vitest';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { tryChatwootPhoneShopping } from './try-chatwoot-phone-shopping';

const mock = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('./orchestrate-shopping-turn', () => ({
  orchestrateShoppingTurn: mock.run,
}));
const tenant = {
  merchantId: 'merchant-1',
  merchantSlug: 'ogabassey',
  currencyCode: 'NGN',
} as AgenticChatTenant;
const state = {
  version: 1 as const,
  targets: [{ model: 'iphone 15', storage: [256], colors: [], conditions: [] }],
  budget: null,
};

it('returns the common answer, checked card, and shopping state through Chatwoot', async () => {
  mock.run.mockResolvedValue({
    reply: {
      text: 'In stock at ₦450,000',
      events: [
        {
          products: [
            {
              id: 'id',
              name: 'iPhone 15',
              slug: 'iphone-15',
              category: 'Smartphones',
              imageUrl: null,
              price: 450000,
              hasVariants: true,
            },
          ],
        },
      ],
    },
    state,
  });
  await expect(
    tryChatwootPhoneShopping({
      tenant,
      history: [
        {
          role: 'assistant',
          content: 'Previous reply and cards',
          productCard: true,
          shoppingState: state,
        },
        { role: 'assistant', content: '', productCard: true },
      ],
      question: 'What about 256 GB?',
      deadlineMs: Date.now() + 15000,
    })
  ).resolves.toMatchObject({
    ok: true,
    reply: { reply: 'In stock at ₦450,000' },
    cards: [
      {
        slug: 'iphone-15',
        name: 'iPhone 15',
        currency: 'NGN',
        productPath: '/ogabassey/smartphones/iphone-15',
        priceLabel: 'From ₦450,000',
      },
    ],
    shoppingState: state,
  });
  expect(mock.run.mock.calls[0][0].prior).toEqual(state);
  expect(mock.run.mock.calls[0][0].kind).toBe('chat');
});

it.each([
  ['Thanks!', state],
  ['How can I contact the store?', undefined],
])('retains the prior card state only across a neutral interlude: %s', async (interlude, expected) => {
  mock.run.mockResolvedValueOnce(null);
  await tryChatwootPhoneShopping({
    tenant,
    history: [
      {
        role: 'assistant',
        content: 'Phone options',
        productCard: true,
        shoppingState: state,
      },
      { role: 'user', content: interlude },
      {
        role: 'assistant',
        content: expected
          ? 'You are welcome.'
          : 'Here is how to contact the store',
      },
    ],
    question: 'What about that one?',
    deadlineMs: Date.now() + 15000,
  });
  expect(mock.run).toHaveBeenLastCalledWith(
    expect.objectContaining({ prior: expected })
  );
});

it('hands control back to Chatwoot when the shared shopping turn fails', async () => {
  mock.run.mockRejectedValueOnce(new Error('Catalog timed out'));
  await expect(
    tryChatwootPhoneShopping({
      tenant,
      history: [],
      question: 'How much is the iPhone 15?',
      deadlineMs: Date.now() + 15000,
    })
  ).resolves.toBeNull();
});

it('discards old card history but keeps a fresh channel hint', async () => {
  const hint = { role: 'user', content: 'Blue', continuityHint: true } as const;
  mock.run.mockResolvedValueOnce(null);
  const question = { role: 'user', content: 'How much is this?' };
  await tryChatwootPhoneShopping({
    tenant,
    history: [
      hint,
      { role: 'user', content: 'Show me iPhone 15' },
      {
        role: 'assistant',
        content: 'iPhone 15',
        productCard: true,
        shoppingState: state,
      },
      { role: 'user', content: 'Show me laptops' },
      { role: 'assistant', content: 'MacBook Air', productCard: true },
    ],
    question: question.content,
    deadlineMs: Date.now() + 15000,
  });
  expect(mock.run).toHaveBeenLastCalledWith(
    expect.objectContaining({ prior: undefined, messages: [hint, question] })
  );
});

it.each([
  false,
  true,
])('keeps only shopping state from after the last privacy boundary (fresh selection: %s)', async (fresh) => {
  mock.run.mockResolvedValueOnce(null);
  const earlier = {
    role: 'assistant' as const,
    content: 'Earlier phone options',
    shoppingState: state,
  };
  const hint = { role: 'user', content: 'Blue', continuityHint: true } as const;
  const boundary = { role: 'user' as const, content: 'Where is my order?' };
  const afterBoundary = fresh
    ? [
        { role: 'user' as const, content: 'Show me iPhone 15' },
        {
          role: 'assistant' as const,
          content: 'Here is the iPhone 15.',
          shoppingState: state,
        },
      ]
    : [];
  const latest = { role: 'user' as const, content: 'How much is that one?' };
  await tryChatwootPhoneShopping({
    tenant,
    history: [hint, earlier, boundary, ...afterBoundary],
    question: latest.content,
    deadlineMs: Date.now() + 15_000,
  });
  expect(mock.run).toHaveBeenLastCalledWith(
    expect.objectContaining({
      messages: [hint, ...afterBoundary, latest],
      prior: fresh ? state : undefined,
    })
  );
});

it('keeps the selected configuration on a transient price check failure', async () => {
  mock.run.mockRejectedValueOnce(new Error('Catalog timed out'));
  const history = [
    {
      role: 'assistant' as const,
      content: 'Phone options',
      shoppingState: state,
    },
  ];
  const failed = await tryChatwootPhoneShopping({
    tenant,
    history,
    question: 'How much is it?',
    deadlineMs: Date.now() + 15000,
  });
  expect(failed).toMatchObject({
    ok: true,
    shoppingState: state,
    reply: { reply: expect.stringContaining('couldn’t check') },
  });

  mock.run.mockRejectedValueOnce(new Error('Catalog timed out'));
  await expect(
    tryChatwootPhoneShopping({
      tenant,
      history,
      question: 'Show me a used Galaxy S24',
      deadlineMs: Date.now() + 15000,
    })
  ).resolves.toBeNull();
});

it('keeps an active phone choice when the catalog is explicitly unavailable', async () => {
  const requested = {
    ...state,
    targets: [{ ...state.targets[0], storage: [128] }],
  };
  mock.run.mockResolvedValueOnce({
    reply: { catalogChecked: false },
    state: requested,
  });
  await expect(
    tryChatwootPhoneShopping({
      tenant,
      history: [
        {
          role: 'assistant',
          content: 'Here is the iPhone 15.',
          shoppingState: state,
        },
      ],
      question: 'Do you have that in 128GB?',
      deadlineMs: Date.now() + 15_000,
    })
  ).resolves.toMatchObject({
    ok: true,
    shoppingState: requested,
    reply: { reply: expect.stringContaining('couldn’t check') },
  });
});

it('hands off when the catalog was unavailable to the shopping turn', async () => {
  mock.run.mockResolvedValueOnce({
    reply: {
      text: 'The catalog is unavailable.',
      events: [],
      catalogChecked: false,
    },
  });
  await expect(
    tryChatwootPhoneShopping({
      tenant,
      history: [],
      question: 'Is the iPhone 15 in stock?',
      deadlineMs: Date.now() + 15000,
    })
  ).resolves.toEqual({ ok: false, reason: 'unavailable' });
});

it('skips the engine when the deadline expired or the shop is outside the rollout', async () => {
  mock.run.mockClear();
  const input = {
    tenant,
    history: [],
    question: 'How much is the iPhone 15?',
    deadlineMs: Date.now() + 15000,
  };
  await expect(
    tryChatwootPhoneShopping({ ...input, deadlineMs: 0 })
  ).resolves.toBeNull();
  await expect(
    tryChatwootPhoneShopping({
      ...input,
      tenant: { ...tenant, merchantSlug: 'another-shop' },
    })
  ).resolves.toBeNull();
  expect(mock.run).not.toHaveBeenCalled();
});

it.each([
  'Can I get that with 128GB and a charger?',
  'Do you have that in 128GB under $100?',
])('preserves general handling when shopping defers %s', async (question) => {
  mock.run.mockResolvedValueOnce(null);
  await expect(
    tryChatwootPhoneShopping({
      tenant,
      history: [
        {
          role: 'assistant',
          content: 'Here is the iPhone 15.',
          shoppingState: state,
        },
      ],
      question,
      deadlineMs: Date.now() + 15_000,
    })
  ).resolves.toBeNull();
});

it('hands a planner failure with retained choices to staff', async () => {
  mock.run.mockResolvedValueOnce({
    state,
    reply: { text: 'Offline', events: [], unavailable: true },
  });
  await expect(
    tryChatwootPhoneShopping({
      tenant,
      history: [],
      question: 'Is it available?',
      deadlineMs: Date.now() + 15000,
    })
  ).resolves.toEqual({ ok: false, reason: 'unavailable' });
});
it('preserves the initiating prompt for the shared privacy check when filtering planner history', async () => {
  mock.run.mockResolvedValueOnce(null);
  const question = '₦400k for the phone';
  const history = [
    { role: 'assistant' as const, content: 'How much have you paid?' },
  ];
  await tryChatwootPhoneShopping({
    tenant,
    history,
    question,
    deadlineMs: Date.now() + 10000,
  });
  const current = { role: 'user', content: question };
  expect(mock.run.mock.lastCall?.[0]).toMatchObject({
    messages: [current],
    channelExchange: [...history, current],
  });
});
it.each([
  { reply: { text: 'Offline', events: [], unavailable: true } },
  { reply: { text: 'No stock check', events: [], catalogChecked: false } },
  { reply: { text: 'Connecting', events: [] }, service: 'handoff' },
])('keeps the revised checkpoint for staff on %j', async (outcome) => {
  const revised = {
    ...state,
    budget: { amount: 300000, currency: 'NGN', exclusive: false },
  };
  mock.run.mockResolvedValueOnce({
    state: revised,
    checkpoint: 'ek1.00000000-0000-4000-8000-000000000001',
    ...outcome,
  });
  await expect(
    tryChatwootPhoneShopping({
      tenant,
      history: [],
      question: '₦300k',
      deadlineMs: Date.now() + 15000,
    })
  ).resolves.toMatchObject({
    ok: true,
    reply: { needsHuman: true },
    shoppingState: {
      ...revised,
      checkpoint: 'ek1.00000000-0000-4000-8000-000000000001',
    },
  });
});
