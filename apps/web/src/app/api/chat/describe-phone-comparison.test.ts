import { expect, it } from 'vitest';
import { describePhoneComparison } from './describe-phone-comparison';

it.each([
  [1024, 'Both have an available 1 TB storage option.'],
  [512, 'iPhone 11 has the larger available storage option of 1 TB.'],
])('formats a comparison against %s GB in shopper-facing units', (storage, line) => {
  expect(
    describePhoneComparison({
      first: {
        productName: 'iPhone 11',
        facts: { name: 'iPhone 11', storage: [1024] },
      },
      second: {
        productName: 'Galaxy S22',
        facts: { name: 'Galaxy S22', storage: [storage] },
      },
      comparingStorage: true,
      comparePrice: false,
      compareSameModel: false,
      qualitativeComparison: false,
      hasBudget: false,
      money: new Intl.NumberFormat('en-NG'),
    })
  ).toContain(line);
});

it('does not claim a product fits a budget when no budget was supplied', () => {
  const text = describePhoneComparison({
    first: {
      productName: 'iPhone 11',
      facts: { name: 'iPhone 11', min: 250000, storage: [] },
    },
    second: { productName: 'Galaxy S22', facts: null },
    comparingStorage: false,
    comparePrice: false,
    compareSameModel: false,
    qualitativeComparison: true,
    hasBudget: false,
    money: new Intl.NumberFormat('en-NG'),
  }).join(' ');
  expect(text).toContain('iPhone 11 is the option I could confirm');
  expect(text).not.toContain('budget');
});
