import { describe, expect, it } from 'vitest';
import {
  normalizeEntryProps,
  type StorefrontBridgeProps,
} from './normalize-bridge-props';

const product = {
  id: 'product-1',
  slug: 'orbit-phone',
  name: 'Orbit Phone',
  price: 450_000,
  currency: 'NGN',
  image: null,
  available: false,
  requiresVariant: true,
  variants: [
    {
      id: 'variant-1',
      sku: 'ORBIT-128',
      label: '128 GB',
      available: false,
    },
  ],
};
const routes = [{ path: '/products/:sku', view: 'product' }] as const;
const bridge = {
  merchantSlug: 'orbit-gadgets',
  route: {
    epoch: 1,
    routeId: 'product',
    canonicalPath: '/products/ORBIT-128?preview=1',
    params: {},
    publicDataRevision: '2:1',
  },
  catalog: { products: [product], revision: '1:1' },
} satisfies StorefrontBridgeProps;

describe('normalizeEntryProps', () => {
  it('selects a product by variant SKU and preserves explicit availability and price', () => {
    const normalized = normalizeEntryProps(bridge, routes);
    expect(normalized).toMatchObject({
      view: 'product',
      pathname: bridge.route.canonicalPath,
      merchantSlug: 'orbit-gadgets',
      publicDataRevision: '2:1',
      productDetail: {
        id: 'product-1',
        slug: 'orbit-phone',
        available: false,
        inStock: false,
        requiresVariant: true,
        variants: [
          { id: 'variant-1', sku: 'ORBIT-128', price: 450_000, inStock: false },
        ],
      },
    });
  });

  it('does not select the sole product when its known SKU differs', () => {
    const unknown = {
      ...bridge,
      route: { ...bridge.route, canonicalPath: '/products/not-a-known-sku' },
    };
    expect(normalizeEntryProps(unknown, routes).productDetail).toBeNull();
  });

  it('passes native storefront props through unchanged', () => {
    const native = normalizeEntryProps(bridge, routes);
    expect(normalizeEntryProps(native, routes)).toBe(native);
  });
});
