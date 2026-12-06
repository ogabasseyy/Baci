import { expect, it } from 'vitest';
import { phoneShoppingFixture } from './run-phone-shopping-history.test-support';
import { runPhoneShoppingTurn } from './run-phone-shopping-turn';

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
  expect(mock.plan).not.toHaveBeenCalled();
});

it.each([
  ['Do you have that in 128GB?', false],
  ['Is that in 128GB in stock?', false],
  ['The first one, is the 128GB in stock?', true],
] as const)('rechecks the verified phone and requested storage when asked %s', async (latest, comparison) => {
  mock.plan.mockResolvedValue({ ...plan, intent: 'clarify', targets: [] });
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
