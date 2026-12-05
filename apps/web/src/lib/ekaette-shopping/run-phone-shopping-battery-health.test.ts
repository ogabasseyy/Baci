import { beforeEach, expect, it, vi } from 'vitest';
import { resolvePhoneIntent } from '@/app/api/chat/ogabassey-phone-intent';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { compileShoppingIntent } from './compile-shopping-intent';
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
  'Can you explain why battery health drops on a used iPhone 14 Pro Max?',
  'Could you please tell me how battery health changes on a used iPhone 14 Pro Max?',
  'What should I check besides battery health when buying a used iPhone 14 Pro Max?',
  'What are the red flags, including battery health, on a used iPhone 14 Pro Max?',
  'Is 85% battery health good for a used iPhone 14 Pro Max?',
  'What is the battery health of the brand-new iPhone 14 Pro Max?',
  'What is the battery health of the Samsung Galaxy S24?',
  'Compare battery health on the iPhone 14 Pro Max and Galaxy S24.',
])('leaves a different battery question to the normal flow: %s', async (question) => {
  expect((await ask(question))?.reply.text ?? '').not.toContain('85% to 95%');
});

it('updates a selected configuration on a battery question before the next price check', async () => {
  const prior: ShoppingState = {
    version: 1,
    targets: [
      {
        model: 'iphone 15',
        storage: [256],
        colors: ['black'],
        conditions: ['used'],
      },
    ],
    budget: { amount: 700000, currency: 'NGN', exclusive: false },
    productIds: ['22222222-2222-4222-8222-222222222222'],
  };
  const turn = await ask(
    'What is the battery health of the used 128GB iPhone 15?',
    { prior }
  );
  expect(turn?.reply.text).toContain('85% to 95%');
  expect(turn?.state).toMatchObject({
    budget: prior.budget,
    targets: [{ storage: [128], colors: ['black'], conditions: ['used'] }],
  });
  expect(turn?.state?.productIds).toBeUndefined();
  await ask('How much is it?', { prior: turn?.state });
  expect(
    mock.answer.mock.lastCall?.[0]?.plannedIntent?.selectionFor('iphone 15', 0)
      ?.storage
  ).toEqual([128]);
});

it('keeps the selected finish and listing when the question mentions an indicator color', async () => {
  const prior: ShoppingState = {
    version: 1,
    targets: [
      {
        model: 'iphone 15',
        storage: [256],
        colors: ['black'],
        conditions: ['used'],
      },
    ],
    budget: null,
    productIds: ['22222222-2222-4222-8222-222222222222'],
  };
  const turn = await ask('Is its battery health indicator green?', { prior });
  expect(turn?.state).toEqual(prior);
  await ask('How much is it?', { prior: turn?.state });
  expect(
    mock.answer.mock.lastCall?.[0]?.plannedIntent?.selectionFor('iphone 15', 0)
      ?.colors
  ).toEqual(['black']);
});

it.each([
  [
    'What is the battery health of the used iPhone 15 under ₦500k?',
    { amount: 500000, currency: 'NGN', exclusive: true },
  ],
  [
    'What is the battery health of the used iPhone 15? Any price is fine.',
    null,
  ],
])('applies budget changes before answering battery health: %s', async (question, budget) => {
  const prior: ShoppingState = {
    version: 1,
    targets: [
      {
        model: 'iphone 15',
        storage: [128],
        colors: [],
        conditions: ['used'],
        budget: { amount: 550000, currency: 'NGN', exclusive: true },
      },
    ],
    budget: { amount: 600000, currency: 'NGN', exclusive: true },
    productIds: ['22222222-2222-4222-8222-222222222222'],
  };
  const turn = await ask(question, { prior });
  expect(turn?.reply.text).toContain('85% to 95%');
  expect(turn?.state?.budget).toEqual(budget);
  expect(turn?.state?.targets[0].budget).toBeUndefined();
  expect(turn?.state?.productIds).toBeUndefined();
  await ask('How much is it?', { prior: turn?.state });
  expect(mock.answer.mock.lastCall?.[0]?.plannedIntent?.budget).toEqual(
    budget ? { amount: budget.amount, exclusive: budget.exclusive } : undefined
  );
});

it('sends a foreign-currency ceiling through normal budget handling before battery guidance', async () => {
  const prior: ShoppingState = {
    version: 1,
    targets: [
      { model: 'iphone 15', storage: [], colors: [], conditions: ['used'] },
    ],
    budget: null,
  };
  expect(
    await ask('What is the battery health of the used iPhone 15 under $500?', {
      prior,
    })
  ).toBeNull();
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

it('keeps a catalog lookup when the unit battery question cannot be answered by manufacturer specs', () => {
  const intent = resolvePhoneIntent([
    {
      role: 'user',
      content:
        'How much is the used iPhone 14 Pro Max and what is its battery health?',
    },
  ]);
  expect(intent?.targets).toEqual(['iphone 14 pro max']);
  expect(intent?.selectionFor('iphone 14 pro max').conditions).toEqual([
    'used',
  ]);
  expect(intent?.topic).toBeUndefined();
});

it('does not research a manufacturer spec for a unit battery measurement', () => {
  const compiled = compileShoppingIntent(
    {
      intent: 'lookup',
      targets: [
        {
          model: 'iphone 14 pro max',
          storage: [],
          colors: [],
          conditions: ['used'],
        },
      ],
      priority: 'battery',
      budget: null,
    },
    'NGN',
    undefined,
    'How much is the used iPhone 14 Pro Max and what is its battery health?'
  );
  expect(compiled?.targets).toEqual(['iphone 14 pro max']);
  expect(compiled?.topic).toBeUndefined();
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
  expect(turn?.reply.text).toContain(
    'can’t confirm that a unit meets your battery health requirement'
  );
  expect(turn?.reply.text).toContain('85% to 95%');
  expect(turn?.reply.events).toEqual([]);
});

it.each([
  'It must have battery health above 90%',
  'Battery health must be above 90%',
  'Battery health must be below 100%',
])('carries a mandatory battery-health follow-up into the next price check: %s', async (question) => {
  const prior: ShoppingState = {
    version: 1,
    targets: [
      {
        model: 'iphone 14 pro max',
        storage: [128],
        colors: [],
        conditions: ['used'],
      },
    ],
    budget: { amount: 800000, currency: 'NGN', exclusive: false },
  };
  const requirement = await ask(question, { prior });
  expect(requirement?.reply.text).toContain(
    'can’t confirm that a unit meets your battery health requirement'
  );
  expect(requirement?.state).toMatchObject({
    budget: prior.budget,
    targets: [{ storage: [128], unverifiedRequirements: true }],
  });
  expect(requirement?.reply.events).toEqual([]);
  expect(mock.answer).not.toHaveBeenCalled();

  await ask('How much is it?', { prior: requirement?.state });
  expect(
    mock.answer.mock.lastCall?.[0]?.plannedIntent?.selectionFor(
      'iphone 14 pro max',
      0
    )
  ).toMatchObject({ unverifiedRequirements: true });
});
