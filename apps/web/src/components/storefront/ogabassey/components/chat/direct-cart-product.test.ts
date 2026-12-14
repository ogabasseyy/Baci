import { expect, it } from 'vitest';
import { directCartProduct } from './direct-cart-product';
import { variants } from './direct-option.test-support';

it('uses the confirmed option for every cart image, stock and price', () => {
  const option = { ...variants[2], stock: 4, managed: true };
  const item = directCartProduct(
    {
      id: 'phone',
      name: 'Phone',
      brand: null,
      category: null,
      description: null,
    },
    'my-phone',
    option
  );
  expect(item).toMatchObject({
    slug: 'my-phone',
    image: option.image,
    imageLarge: option.image,
    images: [{ url: option.image }],
    stock: 4,
    manage_stock: true,
    price: option.price,
  });
});
