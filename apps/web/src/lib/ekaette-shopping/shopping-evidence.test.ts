import { expect, it } from 'vitest';
import { shoppingBrief } from './shopping-evidence';

it.each([
  ['How much is iPhone 13? I need 128GB.', [128], []],
  ['How much is iPhone 13 in blue? I need 128GB.', [128], ['blue']],
  ['How much is iPhone 13? My last phone was red.', [], []],
] as const)('binds only verified follow-up dimensions to the original subject in %s', (text, storage, colors) => {
  const brief = shoppingBrief(text, 'NGN', {
    action: 'price',
    priority: null,
    subject: null,
  });
  expect(brief.models).toEqual(['iphone 13']);
  expect(brief.options).toMatchObject({ storage, colors });
});
