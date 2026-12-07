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
});
