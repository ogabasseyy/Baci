import { describe, expect, it } from 'vitest';
import {
  type PreviewCatalogBucketLike,
  queryStagedPreviewCatalogFromR2,
} from './preview-catalog';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const DIGEST = 'd'.repeat(64);

describe('queryStagedPreviewCatalogFromR2', () => {
  it('filters search and resolves PDP from tenant-and-digest-pinned R2 snapshot while rejecting tenant mismatch', async () => {
    const snapshotJson = JSON.stringify({
      merchantId: MERCHANT_ID,
      generation: 1,
      availabilityGeneration: 1,
      products: [
        {
          id: '22222222-2222-4222-8222-222222222222',
          slug: 'draft-phone',
          name: 'Draft Orbit Phone',
          brand: 'Orbit',
          condition: 'new',
          categorySlug: 'phones',
          price: 500_000,
          priceNgn: 500_000,
          inStock: true,
          available: true,
          variants: [],
        },
      ],
    });
    const fakeBucket = {
      get: async (key: string) =>
        key === `releases/${MERCHANT_ID}/previews/${DIGEST}/catalog.json`
          ? { body: new Response(snapshotJson).body }
          : null,
    } satisfies PreviewCatalogBucketLike;

    const searchRes = await queryStagedPreviewCatalogFromR2({
      bucket: fakeBucket,
      merchantId: MERCHANT_ID,
      buildDigest: DIGEST,
      isSearch: true,
      normalizedParams: new URLSearchParams('q=draft&category=phones'),
    });
    expect((searchRes?.products as unknown[])?.length).toBe(1);

    const pdpRes = await queryStagedPreviewCatalogFromR2({
      bucket: fakeBucket,
      merchantId: MERCHANT_ID,
      buildDigest: DIGEST,
      isSearch: false,
      normalizedParams: new URLSearchParams('productSlug=draft-phone'),
    });
    expect((pdpRes?.product as { slug?: string })?.slug).toBe('draft-phone');

    const mismatch = await queryStagedPreviewCatalogFromR2({
      bucket: {
        get: async () => ({ body: new Response(snapshotJson).body }),
      },
      merchantId: '99999999-9999-4999-8999-999999999999',
      buildDigest: DIGEST,
      isSearch: true,
      normalizedParams: new URLSearchParams(),
    });
    expect(mismatch).toBeNull();
  });
});
