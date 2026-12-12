import { expect, it } from 'vitest';
import type { Product as CartProduct } from '@/lib/products';
import { getVariantModel } from './critical-variant-model';

const variantCartProduct: CartProduct = {
  brand: 'Xiaomi',
  condition: 'new',
  description: 'Redmi Pad 2',
  gtin: '',
  has_variants: true,
  id: 'redmi-pad-2',
  image: 'https://cdn.ogabassey.com/redmi-pad-2.avif',
  imageHint: 'Redmi Pad 2',
  imageLarge: 'https://cdn.ogabassey.com/redmi-pad-2.avif',
  manage_stock: true,
  mpn: 'redmi-pad-2',
  name: 'Redmi Pad 2',
  price: 237_674.42,
  status: 'active',
  stock: 10,
  variants: [
    {
      attributes: { ram: '4GB', storage: '128GB' },
      id: 'variant-128-4',
      merchant_id: 'merchant-1',
      price_override: 237_674.42,
      product_id: 'redmi-pad-2',
      stock_quantity: 10,
    },
    {
      attributes: { ram: '8GB', storage: '256GB' },
      id: 'variant-256-8',
      merchant_id: 'merchant-1',
      price_override: 278_418.6,
      product_id: 'redmi-pad-2',
      stock_quantity: 8,
    },
  ],
};
it('reuses only the latest configuration for the same immutable product', () => {
  const axes = ['storage'];
  const options = { storage: ['128GB', '256GB'] };
  const read = () => getVariantModel(variantCartProduct, axes, options);
  const first = read();
  expect(first.renderableVariantAxes).toContain('storage');
  expect(first.hiddenRequiredVariantAxes).toContain('ram');
  expect(read()).toBe(first);
  expect(getVariantModel({ ...variantCartProduct }, axes, options)).not.toBe(
    first
  );
  expect(getVariantModel(variantCartProduct, [...axes], options)).not.toBe(
    first
  );
  const second = read();
  expect(second).not.toBe(first);
  expect(getVariantModel(variantCartProduct, axes, { ...options })).not.toBe(
    second
  );
});
