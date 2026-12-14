import { expect, it } from 'vitest';
import { petrockGiftCardProductSchema } from './petrock-gift-card-product';

it('only accepts a USD gift card with quantity as the sole order field', () => {
  const product = {
    name: 'PlayStation fixture',
    availability: 'in-stock',
    price: '4.4200',
    fields: [{ name: 'Quantity', type: 'quantity' }],
  };
  expect(
    petrockGiftCardProductSchema.safeParse({
      data: { currency: 'USD', product },
    }).success
  ).toBe(true);
  expect(
    petrockGiftCardProductSchema.safeParse({
      data: {
        currency: 'USD',
        product: {
          ...product,
          fields: [{ name: 'Quantity', type: 'quantity' }, { name: 'Email' }],
        },
      },
    }).success
  ).toBe(false);
  expect(
    petrockGiftCardProductSchema.safeParse({
      data: { currency: 'EUR', product },
    }).success
  ).toBe(false);
});
