import { describe, expect, it } from 'vitest';
import type { ProductVariant } from '@/lib/products';
import type { LcpRouteProduct } from './category-product-lcp-projection';
import { ogabasseyPilotCopy } from './ogabassey-pilot-copy';

const first: ProductVariant = {
  id: 'first',
  merchant_id: 'store',
  product_id: 'phone',
  attributes: { storage: '64GB', ram: '4GB' },
  condition: 'new',
  price_override: 160000,
  stock_quantity: 0,
};
const second: ProductVariant = {
  ...first,
  id: 'second',
  attributes: { storage: '128GB', ram: '4GB' },
  price_override: 160900,
};
const product: LcpRouteProduct = {
  id: 'phone',
  brand: 'Infinix',
  name: 'Infinix Smart 20',
  slug: 'infinix-smart-20',
  category_slug: 'smartphones',
  description: '',
  image: '',
  imageHint: '',
  imageLarge: '',
  gtin: '',
  mpn: '',
  stock: 0,
  manage_stock: false,
  has_variants: true,
  status: 'active',
  variants: [first, second],
};
const range = { min: 160000, max: 160900, hasRange: true };
describe('ogabasseyPilotCopy', () => {
  it('prices both choices from current data, even if a previous price changed', () => {
    const result = ogabasseyPilotCopy(
      { ...product, variants: [{ ...first, price_override: 149000 }, second] },
      { ...range, min: 149000 }
    );
    expect(result?.title).toContain('From ₦149,000');
    expect(result?.description).toContain(
      '64GB for ₦149,000 or 128GB for ₦160,900'
    );
  });
  it('rejects malformed, missing or unsupported attributes', () => {
    for (const attributes of [
      null,
      { storage: 128 },
      { storage: '32MB' },
      { storage: '64GB', sim_type: 'Unknown' },
      { storage: '64GB', ram: 'bad' },
    ]) {
      expect(
        ogabasseyPilotCopy(
          {
            ...product,
            variants: [
              {
                ...first,
                attributes:
                  attributes as unknown as ProductVariant['attributes'],
              },
              second,
            ],
          },
          range
        )
      ).toBeNull();
    }
  });
  it('leaves mixed offer sources and inconsistent ranges to standard metadata', () => {
    expect(
      ogabasseyPilotCopy(
        {
          ...product,
          offers: [
            {
              id: 'offer',
              condition: 'used',
              price: 160000,
              stock_quantity: 0,
            },
          ],
        },
        range
      )
    ).toBeNull();
    for (const changed of [
      { min: 155000 },
      { max: 162000 },
      { hasRange: false },
    ])
      expect(ogabasseyPilotCopy(product, { ...range, ...changed })).toBeNull();
  });
  it('never truncates one of two unusually long quotes', () => {
    const variants = [1, 2].map(
      (n): ProductVariant => ({
        ...first,
        id: String(n),
        condition: 'refurbished',
        attributes: {
          storage: `${n}024GB`,
          ram: '128GB',
          sim_type: 'Physical + eSIM',
        },
        price_override: n * 1e12,
      })
    );
    expect(
      ogabasseyPilotCopy(
        { ...product, variants },
        { min: 1e12, max: 2e12, hasRange: true }
      )
    ).toBeNull();
  });
});
