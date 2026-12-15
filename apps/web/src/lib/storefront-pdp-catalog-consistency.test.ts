import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import type { StorefrontDatabase } from '@/types/storefront-database';
import { readStorefrontPdpCoreSnapshot } from './storefront-pdp-core-snapshot';

const product = {
  id: 'p',
  merchant_id: OGABASSEY_MERCHANT_ID,
  status: 'active',
  variant_model: 'sku_matrix',
  variant_count: 2,
  variants_truncated: false,
  product_variants: ['256GB', '512GB'].map((storage) => ({
    id: storage,
    product_id: 'p',
    attributes: { Storage: storage, ram: '16GB RAM' },
  })),
  variant_attributes: [
    { param: 'storage', options: ['256GB', '128GB'] },
    { param: 'RAM', options: ['16GB', '32GB'] },
  ],
  schema_markup: { offers: { price: 999 }, brand: { name: 'HP' } },
};
async function snapshot(
  data: Record<string, unknown>,
  merchantId: string = OGABASSEY_MERCHANT_ID
) {
  const client = {
    rpc: vi.fn().mockResolvedValue({
      data: [{ resolution_status: 'found', product_data: data }],
      error: null,
      status: 200,
    }),
  } as unknown as SupabaseClient<StorefrontDatabase>;
  const result = await readStorefrontPdpCoreSnapshot(client, {
    merchantId,
    productSlug: 'laptop',
  });
  if (result.status !== 'found' || result.value.kind !== 'product')
    throw new Error('missing product');
  return result.value.product;
}
it('regression: drops phantom RAM and includes missing drives without modifying SKU rows', async () => {
  const actual = await snapshot(product);
  expect(actual.variant_attributes).toEqual([
    { param: 'storage', options: ['256GB', '512GB'] },
    { param: 'RAM', options: ['16GB'] },
  ]);
  expect(actual.product_variants).toEqual(product.product_variants);
  expect(product.variant_attributes[0]?.options).toContain('128GB');
});
it('regression: filters stale saved offers before they can override live price and stock', async () => {
  const actual = await snapshot({
    ...product,
    variant_model: 'legacy',
    product_variants: [],
  });
  expect(actual.schema_markup).toEqual({ brand: { name: 'HP' } });
  expect(product.schema_markup.offers.price).toBe(999);
});
it('keeps axis ordering, equivalent values, and unrelated metadata in legacy map declarations', async () => {
  const actual = await snapshot({
    ...product,
    variant_attributes: {
      storage_capacity: ['512GB', '256 GB', '1TB'],
      camera: 'HD',
    },
  });
  expect(actual.variant_attributes).toEqual({
    storage_capacity: ['512GB', '256 GB'],
    camera: 'HD',
  });
});
it('retains the original options for partial, foreign, and legacy variant sets', async () => {
  for (const changes of [
    { variant_count: 3 },
    { variant_model: 'legacy' },
    {
      product_variants: [
        product.product_variants[0],
        {
          id: 'foreign',
          product_id: 'q',
          attributes: { Storage: '512GB', ram: '16GB RAM' },
        },
      ],
    },
    {
      product_variants: [
        product.product_variants[0],
        { product_id: 'p', attributes: { Storage: '512GB', ram: '16GB RAM' } },
      ],
    },
  ]) {
    expect(
      (await snapshot({ ...product, ...changes })).variant_attributes
    ).toEqual(product.variant_attributes);
  }
});
it('reconciles a complete storage axis without guessing missing RAM', async () => {
  const actual = await snapshot({
    ...product,
    product_variants: [
      product.product_variants[0],
      { id: '512GB', product_id: 'p', attributes: { Storage: '512GB' } },
    ],
  });
  expect(actual.variant_attributes).toEqual([
    { param: 'storage', options: ['256GB', '512GB'] },
    product.variant_attributes[1],
  ]);
});
it('does not change another merchant or a mismatched tenant', async () => {
  expect(await snapshot(product, 'other')).toEqual(product);
  const other = { ...product, merchant_id: 'other' };
  expect(await snapshot(other)).toEqual(other);
  expect(await snapshot(other, 'other')).toEqual(other);
});
it('reconciles scalar map options while preserving single-value declarations', async () => {
  const result = await snapshot({
    ...product,
    variant_attributes: { Storage: '128GB', ram: '8GB', camera: 'HD' },
  });
  expect(result.variant_attributes).toEqual({
    Storage: ['256GB', '512GB'],
    ram: '16GB RAM',
    camera: 'HD',
  });
});
it('reconciles scalar list options without dropping metadata or guessing incomplete values', async () => {
  const variant_attributes = [
    { param: 'Storage', options: '512GB', label: 'Disk' },
    { param: 'RAM', options: '16GB' },
    { param: 'colour', options: 'Green' },
  ];
  const result = await snapshot({ ...product, variant_attributes });
  expect(result.variant_attributes).toEqual([
    { param: 'Storage', options: ['512GB', '256GB'], label: 'Disk' },
    variant_attributes[1],
    variant_attributes[2],
  ]);
  expect(
    (
      await snapshot({
        ...product,
        variant_attributes,
        variant_count: 3,
      })
    ).variant_attributes
  ).toEqual(variant_attributes);
});
it('falls back per ambiguous axis while accepting equivalent aliases', async () => {
  const [one, two] = product.product_variants;
  const actual = await snapshot({
    ...product,
    product_variants: [
      {
        ...one,
        attributes: {
          Storage: '256GB',
          storage_capacity: '1TB',
          ram: '16GB RAM',
          ram_options: '16GB',
        },
      },
      two,
    ],
  });
  expect(actual.variant_attributes).toEqual([
    product.variant_attributes[0],
    { param: 'RAM', options: ['16GB'] },
  ]);
});
it('preserves declared choices if duplicate rows disguise an incomplete matrix', async () => {
  const first = product.product_variants[0];
  expect(
    (await snapshot({ ...product, product_variants: [first, first] }))
      .variant_attributes
  ).toEqual(product.variant_attributes);
});
it('keeps non-offer graph data while removing embedded and standalone offers', async () => {
  const schema_markup = {
    '@graph': [
      { '@type': 'Product', name: 'HP', offers: { price: 1 } },
      { '@type': 'Offer', price: 2 },
      { '@type': ['https://schema.org/AggregateOffer'], lowPrice: 3 },
      { '@type': 'Brand', name: 'HP' },
    ],
    brand: { name: 'HP' },
  };
  const actual = await snapshot({ ...product, schema_markup });
  expect(actual.schema_markup).toEqual({
    '@graph': [
      { '@type': 'Product', name: 'HP' },
      { '@type': 'Brand', name: 'HP' },
    ],
    brand: { name: 'HP' },
  });
  expect(schema_markup['@graph']).toHaveLength(4);
});
it('drops phantom labels from mixed option lists just as the storefront ignores non-text entries', async () => {
  const actual = await snapshot({
    ...product,
    variant_attributes: [{ param: 'RAM', options: [8, '12GB'] }],
  });
  expect(actual.variant_attributes).toEqual([
    { param: 'RAM', options: ['16GB RAM'] },
  ]);
});
it('strips saved InStock schema_markup offers from recovered archived PDP snapshots across merchants', async () => {
  const archivedOgabassey = await snapshot({
    ...product,
    status: 'archived',
    schema_markup: {
      offers: {
        '@type': 'Offer',
        availability: 'https://schema.org/InStock',
        price: 850000,
      },
      brand: { name: 'HP' },
    },
  });
  expect(archivedOgabassey.schema_markup).toEqual({ brand: { name: 'HP' } });

  const archivedOtherMerchant = await snapshot(
    {
      ...product,
      merchant_id: 'other-merchant',
      status: 'archived',
      schema_markup: {
        offers: {
          '@type': 'Offer',
          availability: 'https://schema.org/InStock',
          price: 500000,
        },
        brand: { name: 'Samsung' },
      },
    },
    'other-merchant'
  );
  expect(archivedOtherMerchant.schema_markup).toEqual({
    brand: { name: 'Samsung' },
  });
});
