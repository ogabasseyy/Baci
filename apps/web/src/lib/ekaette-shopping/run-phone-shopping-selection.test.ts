import { expect, it } from 'vitest';
import {
  item,
  mock,
  options,
  plan,
  user,
} from './run-phone-shopping-history.test-support';
import { runPhoneShoppingTurn } from './run-phone-shopping-turn';

it.each([
  'Why?',
  'Why did you recommend the iPhone 15 for my budget?',
  'Why did you favour the iPhone 15 within my budget for photography?',
])('keeps the verified shopping choice and budget when explaining it: %s', async (latest) => {
  mock.plan.mockResolvedValue({ ...plan, intent: 'other', targets: [] });
  const budget = { amount: 500000, currency: 'NGN', exclusive: true };
  const turn = await runPhoneShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [{ ...plan.targets[0], model: 'iphone 15' }],
      budget,
    },
    messages: [user('Which phone do you recommend?'), user(latest)],
  });
  expect(turn?.state).toMatchObject({
    budget,
    targets: [{ model: 'iphone 15' }],
  });
  expect(turn?.reply.text).toContain('₦450,000');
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
  expect(mock.plan).not.toHaveBeenCalled();
});
