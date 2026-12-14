import { expect, it } from 'vitest';
import { toCartSelection } from './direct-cart-selection';
import { variants } from './direct-option.test-support';
import { variantChoices } from './direct-variant-choices';
import { selectVariant } from './select-direct-variant';

it('keeps storage and condition across a colour change and carries the exact variant to cart', () => {
  const selected = selectVariant(variants, variants[1], 'Color', 'Yellow');
  expect(selected?.id).toBe('yellow');
  expect(toCartSelection(variants[2])).toMatchObject({
    variantId: 'yellow',
    storage: '256GB',
    color: 'Yellow',
    condition: 'used',
    variantAttributes: variants[2].attributes,
  });
  expect(variantChoices(variants).map((x) => x.label)).toEqual([
    'Storage',
    'Color',
    'Condition',
  ]);
});
