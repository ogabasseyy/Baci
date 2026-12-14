import { expect, it } from 'vitest';
import { directCartProduct } from './direct-cart-product';
import { variants } from './direct-option.test-support';

it.each([[4,4],[null,1]])('uses the exact photo and conservative cart limit when the count is %s', (count,limit) => {
  const option = { ...variants[2], stock: count, managed: true };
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
    stock: limit,
    manage_stock: true,
    price: option.price,
  });
});
