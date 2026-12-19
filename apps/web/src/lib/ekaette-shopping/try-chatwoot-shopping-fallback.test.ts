import { expect, it } from 'vitest';
import {
  mock,
  state,
  tenant,
  tryChatwootPhoneShopping,
} from './try-chatwoot-phone-shopping.test-support';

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
