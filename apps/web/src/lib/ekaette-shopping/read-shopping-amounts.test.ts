import { expect, it } from 'vitest';
import { readShoppingAmounts } from './read-shopping-amounts';

it.each([
  'USD 300k',
  '300k USD',
  '4K video at 60fps',
  'iPhone 11 256GB',
  '16GB, 5000mAh',
  '₦300k in dollars',
])('does not turn a specification or foreign amount into a naira budget: %s', (text) => {
  expect(readShoppingAmounts(text, 'NGN').size).toBe(0);
});
it('keeps separate money values distinct and scoped to the storefront currency', () => {
  expect([...readShoppingAmounts('300k or ₦450,000', 'NGN')]).toEqual([
    300000, 450000,
  ]);
  expect(readShoppingAmounts('₦450,000', 'USD').size).toBe(0);
});
it.each([
  ['USD 750', 'USD', 750],
  ['EUR 1,250', 'EUR', 1250],
  ['790 GHS.', 'GHS', 790],
  ['USD 790', 'GHS', undefined],
  ['256GB', 'USD', undefined],
  ['£600', 'USD', undefined],
])('validates an explicit amount %s for %s', (text, currency, expected) => {
  expect([...readShoppingAmounts(String(text), String(currency))]).toEqual(
    expected ? [expected] : []
  );
});
it.each([
  'under 500,000',
  'under ₦ 500,000',
  'under 500 thousand',
  '₦ 500 k',
  'Under 500000 please',
  'NGN 500 thousand',
])('reads the full amount in %s', (text) => {
  expect([...readShoppingAmounts(text, 'NGN')]).toEqual([500000]);
});
it.each([
  '500,000 USD',
  '500 thousand dollars',
  '5000 mAh',
  '8 K video',
  '1200 Hz',
  '16 GB of RAM',
  '128 GB',
  '10,000 mAh battery',
  '50 MP camera',
])('rejects non-money and unsupported currency spans in %s', (text) =>
  expect([...readShoppingAmounts(text, 'NGN')]).toEqual([]));
it.each([
  ['iPhone 15 USD 750', 'USD', [750]],
  ['GHS 500 USD', 'USD', []],
  ['GHS 500 USD', 'GHS', []],
  ['750 USD iPhone 15', 'USD', [750]],
  ['USD 256 GB', 'USD', []],
  ['600,000 NGN USD', 'NGN', []],
] as const)('reads only a complete price from %s for %s', (text, currency, amounts) => {
  expect([...readShoppingAmounts(text, currency)]).toEqual(amounts);
});
it.each([
  'iPhone 15 NGN 500,000',
  'iPhone 15 ₦ 500,000',
  'iPhone 15 NGN 500k',
])('uses a currency prefix once in %s', (text) => {
  expect([...readShoppingAmounts(text, 'NGN')]).toEqual([500000]);
});

it('requires a pending budget slot for a standalone currency answer', async () => {
  const { verifiedBudget } = await import('./read-shopping-amounts');
  expect(verifiedBudget('₦400k', 'NGN')).toBeUndefined();
  expect(verifiedBudget('₦400k', 'NGN', true)?.amount).toBe(400000);
});
it.each([
  'USD',
  'GHS',
  'EUR',
])('uses the pending store currency %s for standalone numbers only', async (currency) => {
  const { verifiedBudget } = await import('./read-shopping-amounts');
  expect(verifiedBudget('500', currency, true)).toEqual({
    amount: 500,
    currency,
    exclusive: false,
  });
  expect(verifiedBudget('1,250.50', currency, true)?.amount).toBe(1250.5);
  for (const content of ['₦500', '500GB', 'my id 500', '0', '12,3', '1e4'])
    expect(verifiedBudget(content, currency, true)).toBeUndefined();
  expect(verifiedBudget('500', currency)).toBeUndefined();
});
it.each([
  '₦500 000',
  '500 000',
  '₦ 500 000',
  'NGN 500 000',
  '500\u202f000',
  '500\u00a0000',
])('reads the whole grouped amount %s', async (value) => {
  const { spendingAnswer, verifiedBudget } = await import(
    './read-shopping-amounts'
  );
  for (const amount of [
    spendingAnswer(value, 'NGN'),
    verifiedBudget(value, 'NGN', true),
  ]) {
    expect(amount?.amount).toBe(500000);
  }
});
it.each([
  '₦500 2000',
  '₦500 0',
  '500000 ₦500000',
  '123 45',
])('rejects partial or repeated amount tokens in %s', async (value) => {
  const { spendingAnswer } = await import('./read-shopping-amounts');
  expect(spendingAnswer(value, 'NGN')).toBeUndefined();
});

it.each([
  ['iPhone 15 under ₦500 000', 'NGN', 500000],
  ['iPhone 15 under NGN 1\u202f250\u202f000', 'NGN', 1250000],
  ['dress under USD 1\u00a0250', 'USD', 1250],
  ['dress under 1 250 GHS', 'GHS', 1250],
] as const)('binds a complete grouped price on the first turn in %s', async (text, currency, amount) => {
  const { verifiedBudget } = await import('./read-shopping-amounts');
  expect([...readShoppingAmounts(text, currency)]).toEqual([amount]);
  expect(verifiedBudget(text, currency)).toEqual({
    amount,
    currency,
    exclusive: true,
  });
});

it.each([
  ['under ₦500 000', 'NGN', 500000, true],
  ['within NGN 1\u202f200\u202f000', 'NGN', 1200000, false],
  ['under 1 250 GHS', 'GHS', 1250, true],
  ['within USD 1 250', 'USD', 1250, false],
] as const)('keeps an explicit bound when resuming with %s', async (value, currency, amount, exclusive) => {
  const { spendingAnswer } = await import('./read-shopping-amounts');
  expect(spendingAnswer(value, currency)).toEqual({
    amount,
    currency,
    exclusive,
  });
});

it.each([
  ['1 million', 1000000],
  ['1.2 million', 1200000],
  ['500 thousand', 500000],
  ['500 k', 500000],
  ['500 THOUSAND.', 500000],
  ['1,250 thousand', 1250000],
] as const)('uses one complete monetary operand in a pending slot for %s', async (text, amount) => {
  const { spendingAnswer, verifiedBudget } = await import(
    './read-shopping-amounts'
  );
  expect(verifiedBudget(text, 'NGN')).toBeUndefined();
  expect(spendingAnswer(text, 'NGN')).toEqual({
    amount,
    currency: 'NGN',
    exclusive: false,
  });
});
it.each([
  '1 million dollars',
  '500 thousand for rent',
  '1 million 128GB',
  '1,000 thousand 3',
  '4K video',
  '500 thousand USD',
  '1 millionth',
  'I transferred 500 thousand',
  '2.5.0',
  '1.2345',
  '1 million or 3 million',
])('requires the pending amount to consume the entire answer in %s', async (text) => {
  const { spendingAnswer } = await import('./read-shopping-amounts');
  expect(spendingAnswer(text, 'NGN')).toBeUndefined();
});
it.each([
  ['iPhone 15 under ₦500 000 128GB', 'NGN', 500000],
  ['iPhone 15 under 500 000 128 GB', 'NGN', 500000],
  ['iPhone 15 under NGN 1\u202f250\u202f000 512 GB', 'NGN', 1250000],
  ['iPhone 15 under USD 1 250 256GB', 'USD', 1250],
  ['laptop under GHS 4 500 16 GB', 'GHS', 4500],
] as const)('binds only the monetary part of %s', async (text, currency, amount) => {
  const { verifiedBudget } = await import('./read-shopping-amounts');
  expect(verifiedBudget(text, currency)).toEqual({
    amount,
    currency,
    exclusive: true,
  });
});

it.each([
  ['under 500', 'USD', 500, true],
  ['under $500', 'USD', 500, true],
  ['at most 5000', 'GHS', 5000, false],
  ['under 500', 'NGN', 500, true],
  ['budget 850', 'EUR', 850, false],
] as const)('applies the local currency to the complete ceiling %s on %s', async (text, currency, amount, exclusive) => {
  const { spendingAnswer } = await import('./read-shopping-amounts');
  expect(spendingAnswer(text, currency)).toEqual({
    currency,
    amount,
    exclusive,
  });
});
it.each([
  'under 500GB',
  'under 500 minutes',
  'rent under 500',
  'under $500',
  'under 500 USD',
  'under 5G',
  'under 4k video',
  'at most 500 and rent',
  'not under 500',
  'under 1e4',
])('rejects unsupported spending answers %s', async (text) => {
  const { spendingAnswer } = await import('./read-shopping-amounts');
  expect(spendingAnswer(text, 'NGN')).toBeUndefined();
});

it.each([
  ['Recommend an iPhone 13 under 500k', 500000],
  ['iPhone 14 128GB below ₦600,000', 600000],
] as const)('resolves an explicit ceiling even with other catalogue numbers pending: %s', async (text, amount) => {
  const { verifiedBudget, spendingAnswer } = await import(
    './read-shopping-amounts'
  );
  const limit = { currency: 'NGN', amount, exclusive: true };
  expect(verifiedBudget(text, 'NGN')).toEqual(limit);
  expect(verifiedBudget(text, 'NGN', true)).toEqual(limit);
  expect(spendingAnswer(text, 'NGN')).toBeUndefined();
});
it.each([
  ['My budget is under USD 500', true],
  ['My budget is below USD 500', true],
  ['My budget is up to USD 500', false],
  ['My budget is under USD 500 and below USD 400', false],
  ['My budget is under USD 400-500', false],
  ['iPhone 15 Pro Max under USD 500', true],
  ['iPhone 15 Pro Max below USD 500', true],
  ['iPhone 15 Pro Max up to USD 500', false],
  ['iPhone 15 Pro Max', false],
  ['iPhone 15 Pro Max under USD 500 and under USD 400', false],
] as const)('keeps the actual pending comparison after a currency correction in %s', async (text, exclusive) => {
  const { pendingBudgetExclusive, spendingAnswer } = await import(
    './read-shopping-amounts'
  );
  const pending = pendingBudgetExclusive(text);
  expect(pending).toBe(exclusive);
  expect(spendingAnswer('800000', 'NGN', pending)).toMatchObject({
    amount: 800000,
    exclusive,
  });
});

it.each([
  4, 5, 8,
])('lets a verified spending slot own a complete %ik scalar without treating specs as money', async (n) => {
  const { spendingAnswer } = await import('./read-shopping-amounts');
  for (const currency of ['NGN', 'GHS']) {
    for (const prefix of ['', 'under ']) {
      const operand = `${prefix + n}k`;
      expect(spendingAnswer(operand, currency)).toEqual({
        amount: n * 1000,
        currency,
        exclusive: !!prefix,
      });
      expect(spendingAnswer(`${operand} video`, currency)).toBeUndefined();
      expect(spendingAnswer(`${operand} 60fps`, currency)).toBeUndefined();
    }
  }
});

it('checks the complete currency and comparator as a single spending answer', async () => {
  const { spendingAnswer } = await import('./read-shopping-amounts');
  expect(spendingAnswer('My budget is under ₦400,000', 'NGN')).toEqual({
    currency: 'NGN',
    amount: 400000,
    exclusive: true,
  });
});
