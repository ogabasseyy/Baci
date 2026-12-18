import { expect, it } from 'vitest';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { phoneShoppingFixture } from './run-phone-shopping-history.test-support';
import { runPhoneShoppingTurn } from './run-phone-shopping-turn';
import { tryChatwootPhoneShopping } from './try-chatwoot-phone-shopping';

const { item, mock, options, plan, user } = phoneShoppingFixture;

it.each([
  ['Why?', 'Which phone would you recommend for photography?'],
  [
    'Why did you favour the iPhone 15 within my budget for photography?',
    'Which phone do you recommend?',
  ],
] as const)('keeps the verified phone, budget, and photography criterion for %s', async (latest, previous) => {
  mock.plan.mockResolvedValue({ ...plan, intent: 'other', targets: [] });
  const budget = { amount: 500000, currency: 'NGN', exclusive: true };
  const turn = await runPhoneShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [{ ...plan.targets[0], model: 'iphone 15' }],
      budget,
    },
    messages: [user(previous), user(latest)],
  });
  expect(turn?.state).toMatchObject({
    budget,
    targets: [{ model: 'iphone 15' }],
  });
  expect(turn?.reply.text).toContain('₦450,000');
  expect(mock.plan).not.toHaveBeenCalled();
  expect(mock.research).toHaveBeenCalledOnce();
  expect(mock.admit).toHaveBeenCalledTimes(2);
});

it('keeps the saved budget when the planner handles an unspecified explanation', async () => {
  const budget = { amount: 500000, currency: 'NGN', exclusive: true };
  const prior = {
    version: 1 as const,
    targets: [{ ...plan.targets[0], model: 'iphone 15' }],
    budget,
  };
  await runPhoneShoppingTurn({
    ...options(),
    prior,
    messages: [user('Which phone do you recommend?'), user('Why?')],
  });
  expect(mock.plan).toHaveBeenCalledWith(expect.objectContaining({ prior }));
});

it('does not spend paid admission when a recommendation explanation has no listing to research', async () => {
  const turn = await runPhoneShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [{ ...plan.targets[0], model: 'galaxy s24' }],
      budget: null,
    },
    messages: [
      user('Should I get the Galaxy S24 for photography?'),
      user('Why did you recommend it for photography?'),
    ],
  });
  expect(turn?.reply.text).toMatch(/couldn’t confirm a listing/i);
  expect(mock.admit).not.toHaveBeenCalled();
  expect(mock.plan).not.toHaveBeenCalled();
});

it.each([
  'Why did you recommend it for photography?',
  'Why do you recommend it for photography?',
  'Why would you choose it?',
])('rechecks the catalog for %s when paid research is unavailable', async (question) => {
  mock.admit.mockResolvedValue('denied');
  const turn = await runPhoneShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [{ ...plan.targets[0], model: 'iphone 15' }],
      budget: null,
    },
    messages: [
      user('Should I get the iPhone 15 for photography?'),
      user(question),
    ],
  });
  expect(turn?.reply.text).toContain('₦450,000');
  expect(turn?.reply.text).toContain(
    'I couldn’t verify camera specifications for iPhone 15.'
  );
  expect(turn?.reply.verifiedSources).toEqual([]);
  expect(mock.snapshot).toHaveBeenCalled();
  expect(mock.research).not.toHaveBeenCalled();
  expect(mock.plan).not.toHaveBeenCalled();
});

it.each([
  ['How much is that in 128GB?', false],
  ['Do you have that in 128GB?', false],
  ['Is that in 128GB in stock?', false],
  ['Is that available in 128GB?', false],
  ['The first one, is the 128GB in stock?', true],
] as const)('rechecks the verified phone and requested storage when asked %s', async (latest, comparison) => {
  mock.plan.mockResolvedValue({ ...plan, intent: 'clarify', targets: [] });
  mock128GbInStock();
  const turn = await runPhoneShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [
        { ...plan.targets[0], model: 'iphone 15', storage: [256] },
        ...(comparison
          ? [{ ...plan.targets[0], model: 'galaxy s22 ultra' }]
          : []),
      ],
      budget: null,
    },
    messages: [user(latest)],
  });
  expect(turn?.state?.targets).toMatchObject([
    { model: 'iphone 15', storage: [128] },
  ]);
  expect(turn?.reply.text).toContain('128 GB');
  expect(turn?.reply.text).toContain('₦420,000');
  expect(turn?.reply.text).toMatch(/in stock/i);
  expect(turn?.reply.events[0]?.products).toMatchObject([{ id: item.id }]);
  expect(mock.admit).not.toHaveBeenCalled();
  expect(mock.plan).not.toHaveBeenCalled();
});

it('checks a saved selection for stock without using paid planning', async () => {
  mock128GbInStock();
  const turn = await runPhoneShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [{ ...plan.targets[0], model: 'iphone 15', storage: [128] }],
      budget: null,
    },
    messages: [user('Do you have that in stock?')],
  });
  expect(turn?.reply.text).toMatch(/iPhone 15 \(128 GB\).*in stock.*₦420,000/i);
  expect(mock.admit).not.toHaveBeenCalled();
  expect(mock.plan).not.toHaveBeenCalled();
});

it('resumes a verified Chatwoot comparison after asking which phone the shopper means', async () => {
  const shoppingState: ShoppingState = {
    version: 1,
    targets: [
      { ...plan.targets[0], model: 'iphone 15', storage: [256] },
      { ...plan.targets[0], model: 'galaxy s22 ultra', storage: [256] },
    ],
    budget: null,
  };
  const history = [
    user('Compare iPhone 15 256GB and Samsung Galaxy S22 Ultra 256GB'),
    {
      role: 'assistant' as const,
      content: 'iPhone 15 and Galaxy S22 Ultra',
      productCard: true as const,
      shoppingState,
    },
  ];
  const ambiguous = 'How much is it?';
  const clarification = await tryChatwootPhoneShopping({
    ...options(),
    history,
    question: ambiguous,
  });
  expect(clarification).toMatchObject({ ok: true, shoppingState });
  if (!clarification?.ok) throw new Error('Expected a clarification reply');
  expect(clarification.reply.reply).toMatch(/which phone/i);

  mock128GbInStock();
  // The planner resolves the ordinal. The channel must not infer it again.
  mock.plan.mockResolvedValueOnce({
    ...plan,
    targets: [
      { ...plan.targets[0], anchor: 'saved', reference: 0, storage: [128] },
    ],
  });
  const outcome = await tryChatwootPhoneShopping({
    ...options(),
    history: [
      ...history,
      user(ambiguous),
      {
        role: 'assistant',
        content: clarification.reply.reply,
        shoppingState: clarification.shoppingState,
      },
    ],
    question: 'The first one, is the 128GB in stock?',
  });
  expect(outcome).toMatchObject({
    ok: true,
    reply: {
      reply: expect.stringMatching(/iPhone 15 \(128 GB\).*in stock.*₦420,000/i),
    },
    cards: [{ slug: item.slug }],
    shoppingState: { targets: [{ model: 'iphone 15', storage: [128] }] },
  });
  expect(mock.plan).toHaveBeenCalledTimes(2);
});

function mock128GbInStock() {
  mock.snapshot.mockResolvedValue({
    status: 'found',
    value: {
      kind: 'product',
      product: {
        ...item,
        has_variants: true,
        product_variants: [
          {
            id: '33333333-3333-4333-8333-333333333333',
            product_id: item.id,
            attributes: { storage: '128GB', color: 'Blue' },
            condition: 'used',
            price_override: 420000,
            stock_quantity: 2,
            in_stock: true,
          },
        ],
      },
    },
  });
}
