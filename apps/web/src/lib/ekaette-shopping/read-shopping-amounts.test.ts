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
