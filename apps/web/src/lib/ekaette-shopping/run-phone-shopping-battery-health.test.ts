import { beforeEach, expect, it, vi } from 'vitest';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { runPhoneShoppingTurn } from './run-phone-shopping-turn';

const mock = vi.hoisted(() => ({
  admit: vi.fn(),
  answer: vi.fn(),
}));
vi.mock('@/lib/tenant-rate-limit', () => ({
  checkTenantRateLimit: mock.admit,
}));
vi.mock('@/app/api/chat/ogabassey-phone-shopping', () => ({
  answerPhoneShopping: mock.answer,
}));

const tenant = {
  merchantId: '11111111-1111-4111-8111-111111111111',
  merchantSlug: 'ogabassey',
  currencyCode: 'NGN',
} as AgenticChatTenant;

function ask(
  question: string,
  options: Partial<Parameters<typeof runPhoneShoppingTurn>[0]> = {}
) {
  return runPhoneShoppingTurn({
    tenant,
    messages: [{ role: 'user', content: question }],
    deadlineMs: Date.now() + 12000,
    signal: new AbortController().signal,
    legacyFallback: true,
    ...options,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mock.admit.mockResolvedValue('denied');
  mock.answer.mockResolvedValue(null);
});

it.each([
  'What battery health do your used iPhones usually have?',
  'What is the battery health on the used iPhone 14 Pro Max?',
])('answers a shop battery question without live inventory work: %s', async (question) => {
  const turn = await ask(question);
  expect(turn?.reply.text).toMatch(/typically have 85% to 95% battery health/i);
  expect(turn?.reply.text).toMatch(/exact percentage varies by unit/i);
  expect(turn?.reply.events).toEqual([]);
  expect(mock.admit).not.toHaveBeenCalled();
  expect(mock.answer).not.toHaveBeenCalled();
});

it.each([
  'What about its battery health?',
  'Battery health?',
])('keeps the selected iPhone and budget on a battery health follow-up: %s', async (question) => {
  const prior: ShoppingState = {
    version: 1,
    targets: [
      {
        model: 'iPhone 14 Pro Max',
        storage: [],
        colors: [],
        conditions: ['used'],
      },
    ],
    budget: { amount: 700000, currency: 'NGN', exclusive: false },
  };
  const turn = await ask(question, { prior });
  expect(turn?.reply.text).toContain('85% to 95%');
  expect(turn?.state).toEqual(prior);
});

it.each([
  'What does battery health mean on an iPhone 14 Pro Max?',
  'What should I check besides battery health when buying a used iPhone 14 Pro Max?',
  'Is 85% battery health good for a used iPhone 14 Pro Max?',
  'What is the battery health of the brand-new iPhone 14 Pro Max?',
  'What is the battery health of the Samsung Galaxy S24?',
  'Compare battery health on the iPhone 14 Pro Max and Galaxy S24.',
])('leaves a different battery question to the normal flow: %s', async (question) => {
  expect((await ask(question))?.reply.text ?? '').not.toContain('85% to 95%');
});

it('keeps Ogabassey’s range scoped to its storefront', async () => {
  expect(
    await ask('What battery health do your used iPhones usually have?', {
      tenant: { ...tenant, merchantSlug: 'another-shop' },
    })
  ).toBeNull();
});

it('keeps the price and adds separately qualified battery guidance', async () => {
  mock.answer.mockResolvedValue({
    events: [],
    text: 'The used iPhone 14 Pro Max is ₦720,000.',
  });
  const turn = await ask(
    'What is the price and battery health of the used iPhone 14 Pro Max?'
  );
  expect(turn?.reply.text).toContain('₦720,000');
  expect(turn?.reply.text).toMatch(/exact percentage varies by unit/i);
});

it('never uses a typical range to certify a minimum battery requirement', async () => {
  mock.answer.mockResolvedValue({
    events: [],
    text: 'I couldn’t verify that requirement.',
  });
  const turn = await ask(
    'Show me a used iPhone 14 Pro Max with at least 90% battery health'
  );
  expect(turn?.reply.text).toContain('couldn’t verify');
  expect(turn?.reply.text).toContain('85% to 95%');
  expect(turn?.reply.events).toEqual([]);
});
