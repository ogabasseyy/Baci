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

  it('evaluates search and PDP across sharded >2 MiB preview snapshots where each shard fits MAX_OUTBOUND_RPC_RAW_BYTES', async () => {
    const base = `releases/${MERCHANT_ID}/previews/${DIGEST}`;
    const objects = new Map<string, string>([
      [
        `${base}/catalog.json`,
        JSON.stringify({
          merchantId: MERCHANT_ID,
          generation: 1,
          availabilityGeneration: 1,
          shardCount: 2,
        }),
      ],
      [
        `${base}/shards/shard-0.json`,
        JSON.stringify({
          merchantId: MERCHANT_ID,
          shardIndex: 0,
          products: [
            {
              id: '22222222-2222-4222-8222-000000000001',
              slug: 'shard-zero-phone',
              name: 'Shard Zero Phone',
              brand: 'Orbit',
              condition: 'new',
              categorySlug: 'phones',
              price: 400_000,
            },
          ],
        }),
      ],
      [
        `${base}/shards/shard-1.json`,
        JSON.stringify({
          merchantId: MERCHANT_ID,
          shardIndex: 1,
          products: [
            {
              id: '22222222-2222-4222-8222-000000000002',
              slug: 'shard-one-laptop',
              name: 'Shard One Laptop',
              brand: 'Nova',
              condition: 'new',
              categorySlug: 'laptops',
              price: 900_000,
            },
          ],
        }),
      ],
    ]);
    const fetchedKeys: string[] = [];
    const shardedBucket: PreviewCatalogBucketLike = {
      get: async (key) => {
        fetchedKeys.push(key);
        const val = objects.get(key);
        return val ? { body: new Response(val).body } : null;
      },
    };

    // Single-product lookup stops immediately after the matching shard without downloading subsequent shards
    const pdpFirstShard = await queryStagedPreviewCatalogFromR2({
      bucket: shardedBucket,
      merchantId: MERCHANT_ID,
      buildDigest: DIGEST,
      isSearch: false,
      normalizedParams: new URLSearchParams('productSlug=shard-zero-phone'),
    });
    expect((pdpFirstShard?.product as { slug?: string })?.slug).toBe(
      'shard-zero-phone'
    );
    expect(fetchedKeys).toEqual([
      `${base}/catalog.json`,
      `${base}/shards/shard-0.json`,
    ]);

    const searchAll = await queryStagedPreviewCatalogFromR2({
      bucket: shardedBucket,
      merchantId: MERCHANT_ID,
      buildDigest: DIGEST,
      isSearch: true,
      normalizedParams: new URLSearchParams(),
    });
    expect((searchAll?.products as unknown[])?.length).toBe(2);

    const pdpSecondShard = await queryStagedPreviewCatalogFromR2({
      bucket: shardedBucket,
      merchantId: MERCHANT_ID,
      buildDigest: DIGEST,
      isSearch: false,
      normalizedParams: new URLSearchParams('productSlug=shard-one-laptop'),
    });
    expect((pdpSecondShard?.product as { slug?: string })?.slug).toBe(
      'shard-one-laptop'
    );

    // Fails closed in both search and single-product modes if cumulative products across shards exceed 512
    objects.set(
      `${base}/shards/shard-0.json`,
      JSON.stringify({
        merchantId: MERCHANT_ID,
        shardIndex: 0,
        products: Array.from({ length: 300 }, (_, idx) => ({
          id: `s0-${idx}`,
          slug: `s0-${idx}`,
        })),
      })
    );
    objects.set(
      `${base}/shards/shard-1.json`,
      JSON.stringify({
        merchantId: MERCHANT_ID,
        shardIndex: 1,
        products: Array.from({ length: 300 }, (_, idx) => ({
          id: `s1-${idx}`,
          slug: `s1-${idx}`,
        })),
      })
    );
    expect(
      await queryStagedPreviewCatalogFromR2({
        bucket: shardedBucket,
        merchantId: MERCHANT_ID,
        buildDigest: DIGEST,
        isSearch: true,
        normalizedParams: new URLSearchParams(),
      })
    ).toBeNull();
    expect(
      await queryStagedPreviewCatalogFromR2({
        bucket: shardedBucket,
        merchantId: MERCHANT_ID,
        buildDigest: DIGEST,
        isSearch: false,
        normalizedParams: new URLSearchParams('productSlug=s1-5'),
      })
    ).toBeNull();
  });

  it('matches secondary categorySlugs/categoryIds, searches description text, and sorts by createdAt DESC then id ASC', async () => {
    const secondaryCatId = '44444444-4444-4444-8444-444444444444';
    const snapshotJson = JSON.stringify({
      merchantId: MERCHANT_ID,
      generation: 1,
      availabilityGeneration: 1,
      products: [
        {
          id: '22222222-2222-4222-8222-000000000001',
          slug: 'older-titanium-pro',
          name: 'Older Orbit Pro',
          description: 'Aerospace titanium-unibody enclosure with OLED panel',
          categorySlug: 'phones',
          categoryId: '33333333-3333-4333-8333-333333333333',
          categorySlugs: ['phones', 'flash-deals'],
          categoryIds: ['33333333-3333-4333-8333-333333333333', secondaryCatId],
          createdAt: '2026-12-01T00:00:00Z',
          priceNgn: 700_000,
        },
        {
          id: '22222222-2222-4222-8222-000000000008',
          slug: 'tie-second-titanium',
          name: 'Tie Second Titanium',
          description: 'Same-timestamp titanium-unibody tie-breaker B',
          categorySlugs: ['flash-deals'],
          categoryIds: [secondaryCatId],
          createdAt: '2026-12-05T00:00:00Z',
          priceNgn: 680_000,
        },
        {
          id: '22222222-2222-4222-8222-000000000005',
          slug: 'tie-first-titanium',
          name: 'Tie First Titanium',
          description: 'Same-timestamp titanium-unibody tie-breaker A',
          categorySlugs: ['flash-deals'],
          categoryIds: [secondaryCatId],
          createdAt: '2026-12-05T00:00:00Z',
          priceNgn: 670_000,
        },
        {
          id: '22222222-2222-4222-8222-000000000009',
          slug: 'newer-titanium-air',
          name: 'Newer Orbit Air',
          description: 'Featherweight titanium-unibody build',
          categorySlug: 'tablets',
          categoryId: '55555555-5555-4555-8555-555555555555',
          categorySlugs: ['tablets', 'flash-deals'],
          categoryIds: ['55555555-5555-4555-8555-555555555555', secondaryCatId],
          createdAt: '2026-12-07T00:00:00Z',
          priceNgn: 650_000,
        },
      ],
    });
    const bucket: PreviewCatalogBucketLike = {
      get: async () => ({ body: new Response(snapshotJson).body }),
    };

    const bySecondarySlugAndDesc = await queryStagedPreviewCatalogFromR2({
      bucket,
      merchantId: MERCHANT_ID,
      buildDigest: DIGEST,
      isSearch: true,
      normalizedParams: new URLSearchParams(
        'category=flash-deals&q=titanium-unibody'
      ),
    });
    const slugs = (
      (bySecondarySlugAndDesc?.products ?? []) as Array<{ slug: string }>
    ).map((p) => p.slug);
    expect(slugs).toEqual([
      'newer-titanium-air',
      'tie-first-titanium',
      'tie-second-titanium',
      'older-titanium-pro',
    ]);

    const bySecondaryCatId = await queryStagedPreviewCatalogFromR2({
      bucket,
      merchantId: MERCHANT_ID,
      buildDigest: DIGEST,
      isSearch: false,
      normalizedParams: new URLSearchParams(
        `productSlug=older-titanium-pro&categoryId=${secondaryCatId}`
      ),
    });
    expect((bySecondaryCatId?.product as { slug?: string })?.slug).toBe(
      'older-titanium-pro'
    );
  });
});
