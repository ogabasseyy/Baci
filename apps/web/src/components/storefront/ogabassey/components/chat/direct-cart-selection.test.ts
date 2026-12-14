import { expect, it } from 'vitest';
import { toCartSelection } from './direct-cart-selection';
import { variants } from './direct-option.test-support';

it('preserves selection and condition in the cart', () => {
  expect(toCartSelection(variants[2])).toMatchObject({
    variantId: 'yellow',
    storage: '256GB',
    color: 'Yellow',
    condition: 'used',
    variantAttributes: variants[2].attributes,
  });
});
it('keeps cart labels for merchant aliases without changing the SKU', () => {
  const variant = {
    ...variants[0],
    attributes: { Colour: 'Red', storage_capacity: '128GB' },
  };
  expect(toCartSelection(variant)).toMatchObject({
    variantId: variant.id,
    color: 'Red',
    storage: '128GB',
    variantAttributes: variant.attributes,
  });
});
