import { expect, it } from 'vitest';
import { describeProductVariants } from './describe-product-variants';

it('keeps supported game platforms and laptop configurations in source order', () => {
  expect(
    describeProductVariants([
      { condition: 'new', attributes: { platform: 'Switch 2' } },
      {
        condition: 'used',
        attributes: {
          processor: 'i5-1145G7',
          display_type: 'WUXGA Touchscreen',
        },
      },
      {
        attributes: { processor: 'supplier quote', platform: 'call for stock' },
      },
    ])
  ).toEqual([
    'New, Switch 2.',
    'Used, i5-1145G7, WUXGA Touchscreen.',
    undefined,
  ]);
});
