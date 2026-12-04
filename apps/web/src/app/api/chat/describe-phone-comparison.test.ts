import { expect, it } from 'vitest';
import { describePhoneComparison } from './describe-phone-comparison';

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
