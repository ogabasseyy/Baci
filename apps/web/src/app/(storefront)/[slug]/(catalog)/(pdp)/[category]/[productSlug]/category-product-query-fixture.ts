import type { Product } from '@/lib/products';

export const sampleProduct: Product = {
  id: 'prod-1',
  name: 'Pixel 9 Pro',
  slug: 'pixel-9-pro',
  description: 'Flagship phone',
  status: 'active',
  price: 900000,
  manage_stock: true,
  stock: 10,
  image: 'https://cdn.example.com/base.jpg',
  imageLarge: 'https://cdn.example.com/base.jpg',
  imageHint: '',
  brand: 'Google',
  gtin: '',
  mpn: '',
  category: 'Smartphones',
  category_slug: 'smartphones',
  variants: [
    {
      id: 'var-base',
      merchant_id: 'merchant-1',
      product_id: 'prod-1',
      condition: 'new',
      price_override: 900000,
      stock_quantity: 5,
      primary_image: 'https://cdn.example.com/base.jpg',
      attributes: { storage: '128GB', color: 'Obsidian' },
    },
    {
      id: 'var-512',
      merchant_id: 'merchant-1',
      product_id: 'prod-1',
      condition: 'new',
      price_override: 1100000,
      stock_quantity: 3,
      primary_image: 'https://cdn.example.com/pixel-512.jpg',
      attributes: { storage: '512GB', color: 'Hazel' },
    },
  ],
  offers: [
    {
      id: 'offer-used-1',
      condition: 'used',
      price: 750000,
      stock_quantity: 2,
    },
  ],
};

export const canonicalSelection = {
  attributes: { storage: '128GB', color: 'Obsidian' },
  variantId: 'var-base',
};

export function productWithUnreadableSibling() {
  const [other, selected] = sampleProduct.variants ?? [];
  if (!other || !selected) throw new Error('test variants missing');
  const commerceProduct = {
    ...sampleProduct,
    variants: [
      {
        ...other,
        get attributes(): never {
          throw new Error('unrelated SKU');
        },
      },
      selected,
    ],
  };
  return { commerceProduct, selected };
}
