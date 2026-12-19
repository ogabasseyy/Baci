import { describe, expect, it } from 'vitest';
import { analyzeFastCatalogBudget } from './fast-catalog-budget';

describe('fast catalog budget analysis', () => {
  it.each([
    '₦1,000,000',
    '1,000,000 NGN',
    'NGN 1m',
  ])('treats %s as an inclusive standalone budget', (text) => {
    const result = analyzeFastCatalogBudget(text, 'NGN');
    expect(result).toMatchObject({
      price: { amount: 1_000_000, exclusive: false },
      invalid: false,
    });
    expect(result.searchText.trim()).toBe('');
  });

  it('does not treat an unmarked contact number as a budget', () => {
    expect(
      analyzeFastCatalogBudget('08031234567', 'NGN').price
    ).toBeUndefined();
  });

  it.each([
    'Can my 500k',
    'Would our ₦500,000',
  ])('treats %s as the shopper’s budget when it asks what the amount covers', (opening) => {
    const result = analyzeFastCatalogBudget(
      `${opening} cover an iPhone 15?`,
      'NGN'
    );
    expect(result.price).toEqual({ amount: 500_000, exclusive: false });
    expect(result.searchText.trim()).toBe('an iPhone 15?');
  });
  it.each([
    'no more than',
    'not more than',
  ])('applies an inclusive ceiling phrased as %s', (phrase) => {
    const result = analyzeFastCatalogBudget(
      `Show an iPhone 15 ${phrase} ₦500k`,
      'NGN'
    );
    expect(result.price).toEqual({ amount: 500_000, exclusive: false });
    expect(result.searchText.trim()).toBe('Show an iPhone 15');
  });

  it.each([
    'Battery health must be below 100%',
    'iPhone 15 with no more than 128 GB',
    'iPhone 15 with at most 128GB',
  ])('keeps non-money limits in the product request: %s', (text) => {
    expect(analyzeFastCatalogBudget(text, 'NGN')).toMatchObject({
      hasBudget: false,
      invalid: false,
      searchText: text,
    });
  });

  it('uses the same attached-currency span for the limit and product query', () => {
    const result = analyzeFastCatalogBudget('Naira charger under 500k naira');
    expect(result.price).toEqual({ amount: 500_000, exclusive: true });
    expect(result.searchText.trim()).toBe('Naira charger');
    expect(result.invalid).toBe(false);
  });

  it.each([
    'under 1.2.3k',
    'under 500,00',
    'under 500 USD',
    'under $500',
  ])('rejects an incomplete or unsupported amount: %s', (text) => {
    expect(analyzeFastCatalogBudget(text).invalid).toBe(true);
  });

  it('does not equate an explicit naira budget with a different store currency', () => {
    expect(analyzeFastCatalogBudget('under 500k naira', 'USD').invalid).toBe(
      true
    );
  });

  it('retains a trailing sentence period after a valid numeric limit', () => {
    expect(analyzeFastCatalogBudget('under 500,000.').price).toEqual({
      amount: 500_000,
      exclusive: true,
    });
  });

  it.each([
    'Try Samsung models',
    'TRY Samsung models',
    'CAD laptop features',
  ])('retains the budget before a separate sentence: %s', (sentence) => {
    const result = analyzeFastCatalogBudget(
      `Show phones under ₦400,000. ${sentence}`,
      'NGN'
    );
    expect(result).toMatchObject({
      price: { amount: 400_000, exclusive: true },
      ambiguousCurrency: false,
      invalid: false,
    });
    expect(result.searchText).toContain(`. ${sentence}`);
  });

  it('keeps AMD Ryzen as a laptop preference after an explicit naira budget', () => {
    const result = analyzeFastCatalogBudget(
      'Show laptops under ₦500,000, AMD Ryzen',
      'NGN'
    );
    expect(result).toMatchObject({
      price: { amount: 500_000, exclusive: true },
      invalid: false,
    });
    expect(result.searchText).toContain('AMD Ryzen');
    expect(
      analyzeFastCatalogBudget('Show laptops under 500 AMD', 'AMD').price
    ).toEqual({ amount: 500, exclusive: true });
  });

  it('bounds work when many Max words appear in a customer message', () => {
    const text = 'max '.repeat(2_000);
    const result = analyzeFastCatalogBudget(text, 'NGN');
    expect(result.invalid).toBe(true);
    expect(result.searchText.trim()).toBe('');
  }, 10_000);

  it('removes many budget spans without repeated whole-string rewrites', () => {
    const result = analyzeFastCatalogBudget('under 1 '.repeat(2_000), 'NGN');
    expect(result.price).toEqual({ amount: 1, exclusive: true });
    expect(result.searchText.trim()).toBe('');
  }, 10_000);
});

it.each([
  'Does it fit within my budget, which is ₦400,000?',
  'Does it fit within my budget ceiling; that is ₦400,000?',
  'Does it fit within my budget which is ₦400,000?',
  'Does it fit within my budget at ₦400,000?',
  'Does it fit within my budget: ₦400,000?',
  'Does it fit within my budget=NGN400,000?',
  'Show phones within my budget at most ₦400,000',
  'Show phones within my budget, ₦400,000',
  'Show phones within my budget – ₦400,000',
  'Show phones within my budget (₦400,000)',
])('reads the new limit in a budget restatement: %s', (question) => {
  expect(analyzeFastCatalogBudget(question, 'NGN')).toMatchObject({
    hasBudget: true,
    invalid: false,
    price: { amount: 400000, exclusive: false },
  });
});

it.each([
  'Show phones under my budget, ₦400,000',
  'Show phones below my budget – ₦400,000',
  'Show phones less than my budget, which is ₦400,000',
])('retains a strict comparator in %s', (question) => {
  expect(analyzeFastCatalogBudget(question, 'NGN')).toMatchObject({
    invalid: false,
    price: { amount: 400_000, exclusive: true },
  });
});

it('resolves a supported currency suffix as the new ceiling', () => {
  expect(
    analyzeFastCatalogBudget('Show phones within my budget, 500 GBP', 'GBP')
  ).toMatchObject({
    referencesPriorBudget: false,
    invalid: false,
    price: { amount: 500, exclusive: false },
  });
});

it.each([
  'Show me laptops within my budget 2024 models',
  'Show me laptops within my budget, 2024 models',
  'Show me laptops within my budget (2024 model)',
  'Show me laptops within my budget 2024',
  'Show me laptops within my budget, 2024',
])('keeps the saved budget and retains the model year: %s', (question) => {
  const result = analyzeFastCatalogBudget(question, 'NGN');

  expect(result).toMatchObject({ referencesPriorBudget: true, invalid: false });
  expect(result.price).toBeUndefined();
  expect(result.searchText).toContain('2024');
});

it.each([
  'Show me laptops within my budget, which is 2024',
  'Show me laptops with a budget of 2024',
  'Show me laptops within my budget ₦2024',
  'Show me laptops within my budget 2024 naira',
])('still accepts a four-digit budget: %s', (question) => {
  expect(analyzeFastCatalogBudget(question, 'NGN')).toMatchObject({
    referencesPriorBudget: false,
    invalid: false,
    price: { amount: 2024, exclusive: false },
  });
});

it.each([
  'Show me laptops within my budget, 4K display',
  'Show me laptops within my budget, 2.8K screen',
  'Show me laptops within my budget, 1440p panel',
  'Show laptops within my budget, 8-core processors',
  'Show laptops within my budget, 16 threads',
])('keeps a display resolution in the product request: %s', (question) => {
  const result = analyzeFastCatalogBudget(question, 'NGN');

  expect(result).toMatchObject({ referencesPriorBudget: true, invalid: false });
  expect(result.price).toBeUndefined();
  expect(result.searchText.trim()).toContain(question.split(', ')[1]);
});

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
