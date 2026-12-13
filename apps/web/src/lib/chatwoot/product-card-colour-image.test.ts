import { expect, it } from 'vitest';
import {
  product,
  productId,
  project,
  variantId,
} from './product-card-projection.test-support';

it('uses the selected colour gallery when a card variant has no valid primary or gallery image', () => {
  const yellow = 'https://cdn.example.test/yellow.avif';
  const result = project(
    product({
      has_variants: true,
      color_images: { ' Yellow ': [yellow] },
      product_variants: [
        {
          id: variantId,
          product_id: productId,
          attributes: { color: 'yellow' },
          primary_image: 'data:bad',
          stock_quantity: 2,
          price_override: 300_000,
        },
      ],
    })
  );
  expect(result).toMatchObject({
    ok: true,
    product: { variants: [{ id: variantId, image: yellow }] },
  });
});
