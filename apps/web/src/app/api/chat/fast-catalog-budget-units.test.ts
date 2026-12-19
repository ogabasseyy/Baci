import { expect, it } from 'vitest';
import { analyzeFastCatalogBudget } from './fast-catalog-budget';

it('keeps a CPU core specification after an unpunctuated budget reference', () => {
  const result = analyzeFastCatalogBudget(
    'Show laptops within my budget 8-core processors',
    'NGN'
  );
  expect(result).toMatchObject({
    referencesPriorBudget: true,
    invalid: false,
    price: undefined,
  });
  expect(result.searchText).toContain('8-core processors');
});

it('recognizes thousands as money when the shopper supplies a currency', () => {
  expect(
    analyzeFastCatalogBudget('Show me a display under ₦4K', 'NGN').price
  ).toEqual({ amount: 4000, exclusive: true });
});

it.each([
  'Show phones within my budget, all 5G models',
  'Show phones within my budget, all 128 GB models',
  'Show phones within my budget 2 SIM slots',
  'Show phones within my budget 2 rear cameras',
])('keeps the numeric specification outside the saved budget in %s', (text) => {
  expect(analyzeFastCatalogBudget(text, 'NGN')).toMatchObject({
    referencesPriorBudget: true,
    invalid: false,
    ambiguousCurrency: false,
    price: undefined,
  });
});

it('keeps CAD software as a laptop preference and recognizes a Canadian dollar budget', () => {
  const result = analyzeFastCatalogBudget(
    'Show laptops under ₦500,000, CAD software',
    'NGN'
  );
  expect(result).toMatchObject({
    price: { amount: 500_000, exclusive: true },
    invalid: false,
  });
  expect(result.searchText).toContain('CAD software');
  expect(
    analyzeFastCatalogBudget('Show laptops under 500 CAD', 'CAD').price
  ).toEqual({ amount: 500, exclusive: true });
});

it.each([
  'Show phones within my budget, top 5 models',
  'Show tablets within my budget, TOP 3 options',
])('keeps the product count outside the saved budget in %s', (text) => {
  const result = analyzeFastCatalogBudget(text, 'NGN');
  expect(result).toMatchObject({
    referencesPriorBudget: true,
    invalid: false,
    ambiguousCurrency: false,
    price: undefined,
  });
  expect(result.searchText).toMatch(/top\s+\d+/i);
});

it('still identifies an explicit ALL currency instead of reusing naira', () => {
  expect(
    analyzeFastCatalogBudget('Show phones within my budget, ALL 5000', 'NGN')
  ).toMatchObject({ invalid: true, unsupportedCurrency: true });
});
it('requires an amount before treating a comparison as a budget range', () => {
  for (const text of [
    'Choose between a used iPhone 11 and a used iPhone 12',
    'Pick between iPhone 11 and iPhone 12 for ₦350k max',
  ])
    expect(analyzeFastCatalogBudget(text, 'NGN').invalid).toBe(false);
  for (const text of [
    'between ₦300k and ₦400k',
    'between 300000 and 400000',
    'between USD 300 and 400',
  ])
    expect(analyzeFastCatalogBudget(text, 'NGN').invalid).toBe(true);
});

it.each([
  ['iPhone 15 under ₦500 000', 'NGN', 500000],
  ['iPhone 15 under NGN 1\u00a0250\u00a0000', 'NGN', 1250000],
  ['iPhone 15 under USD 1 250', 'USD', 1250],
] as const)('consumes the complete grouped budget in %s', (text, currency, amount) => {
  const result = analyzeFastCatalogBudget(text, currency);
  expect(result.price).toEqual({ amount, exclusive: true });
  expect(result.searchText.trim()).toBe('iPhone 15');
  expect(result.priceStart).toBe('iPhone 15 '.length);
});
it.each([
  '₦500 12',
  '₦500 000 12',
  '₦500 000 1234',
  '₦500 000 1234 nonsense',
  'USD 500 2000',
  '₦500 128 GB',
])('never accepts a partial or ambiguous limit in %s', (amount) => {
  const result = analyzeFastCatalogBudget(
    `iPhone 15 under ${amount}`,
    amount.startsWith('USD') ? 'USD' : 'NGN'
  );
  expect(result.invalid).toBe(true);
  expect(result.price).toBeUndefined();
});

it.each([
  '₦500k 128GB',
  '₦500 000 128GB',
  'NGN 500 000 128 GB',
  '500\u202f000 128GB',
  '₦500k 128 GB',
  '₦500,000 128GB',
  'NGN 500000 128GB',
])('retains complete monetary and specification operands for %s', (input) => {
  const result = analyzeFastCatalogBudget(`iPhone 15 under ${input}`, 'NGN');
  expect(result.invalid).toBe(false);
  expect(result.price).toEqual({ amount: 500000, exclusive: true });
  expect(result.searchText.trim()).toContain('128');
});
