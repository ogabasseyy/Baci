import { describe, expect, it } from 'vitest';
import { withDistributedMerchantR2Lease } from './wfp-distributed-merchant-lease';
import { writeMerchantPreviewGrantIndex } from './wfp-preview-grant-index';
import { preparePromotionRollbackSnapshot } from './wfp-promotion-rollback-snapshot';
import { createCloudflareR2StoragePort } from './wfp-r2-storage-port';

const ACCOUNT_ID = '17f9bcc57406cccc35f867a0545fa5ed';

describe('createCloudflareR2StoragePort cold-instance ETag HEAD fallback', () => {
  it('resolves authoritative ETags via signed HEAD on cold-instance cache misses across promotion snapshots, preview grant CAS, and merchant leases', async () => {
    const merchantId = '11111111-1111-4111-8111-111111111111';
    const grantKey = `routing/previews/merchants/${merchantId}.json`;
    const headKeys: string[] = [];
    let etagSeq = 1;
    const store = new Map<string, { bytes: Uint8Array; etag: string }>([
      [
        'routing/slugs/orbit.json',
        {
          bytes: new TextEncoder().encode(
            JSON.stringify({ merchantId, merchantSlug: 'orbit' })
          ),
          etag: '"etag-slug-seed"',
        },
      ],
      [
        grantKey,
        {
          bytes: new TextEncoder().encode(
            JSON.stringify({
              merchantId,
              merchantSlug: 'orbit',
              activeDigests: ['a'.repeat(64)],
            })
          ),
          etag: '"etag-grant-seed"',
        },
      ],
    ]);

    const makeColdPort = () =>
      createCloudflareR2StoragePort({
        accountId: ACCOUNT_ID,
        accessKeyId: 'ak',
        secretAccessKey: 'sk',
        fetchImpl: (async (input, init) => {
          const method = init?.method ?? 'GET';
          const headers = new Headers(init?.headers);
          const key = decodeURIComponent(
            new URL(String(input)).pathname.replace(
              /^\/baci-storefront-releases\//,
              ''
            )
          );
          if (method === 'HEAD') {
            headKeys.push(key);
            const found = store.get(key);
            return found
              ? new Response(null, {
                  status: 200,
                  headers: { etag: found.etag },
                })
              : new Response(null, { status: 404 });
          }
          if (method === 'GET') {
            const found = store.get(key);
            return found
              ? new Response(found.bytes.slice().buffer, { status: 200 })
              : new Response('NoSuchKey', { status: 404 });
          }
          if (method === 'PUT') {
            const cur = store.get(key);
            if (headers.get('if-none-match') === '*' && cur)
              return new Response(null, { status: 412 });
            if (
              headers.get('if-match') &&
              cur?.etag !== headers.get('if-match')
            )
              return new Response(null, { status: 412 });
            const nextEtag = `"etag-put-${etagSeq++}"`;
            store.set(key, {
              bytes: new Uint8Array(init?.body as ArrayBuffer),
              etag: nextEtag,
            });
            return new Response(null, { status: 200 });
          }
          if (method === 'DELETE') {
            store.delete(key);
            return new Response(null, { status: 204 });
          }
          return new Response(null, { status: 405 });
        }) as typeof fetch,
      });

    const coldSnapshotPort = makeColdPort();
    const snap = await preparePromotionRollbackSnapshot({
      slugKey: 'routing/slugs/orbit.json',
      effectiveDomains: [],
      previousR2Domain: null,
      previousR2Domains: [],
      pendingSupersededDomains: [],
      getR2Object: coldSnapshotPort.getR2Object,
      getR2ObjectEtag: coldSnapshotPort.getR2ObjectEtag,
      putR2Object: coldSnapshotPort.putR2Object,
      putR2ObjectIfMatch: coldSnapshotPort.putR2ObjectIfMatch,
      deleteR2Object: coldSnapshotPort.deleteR2Object,
    });
    expect(snap.initialSlugEtag).toBe('"etag-slug-seed"');

    const coldGrantPort = makeColdPort();
    const grantRes = await writeMerchantPreviewGrantIndex({
      merchantId,
      merchantSlug: 'orbit',
      buildDigest: 'b'.repeat(64),
      getR2Object: coldGrantPort.getR2Object,
      getR2ObjectEtag: coldGrantPort.getR2ObjectEtag,
      putR2ObjectIfMatch: coldGrantPort.putR2ObjectIfMatch,
    });
    expect(grantRes.evictedDigests).toEqual([]);
    const persistedGrant = JSON.parse(
      new TextDecoder().decode(store.get(grantKey)?.bytes)
    ) as { activeDigests: string[] };
    expect(persistedGrant.activeDigests).toEqual([
      'b'.repeat(64),
      'a'.repeat(64),
    ]);

    const coldLeasePort = makeColdPort();
    const leaseValue = await withDistributedMerchantR2Lease({
      merchantId,
      getR2Object: coldLeasePort.getR2Object,
      getR2ObjectEtag: coldLeasePort.getR2ObjectEtag,
      putR2ObjectIfMatch: coldLeasePort.putR2ObjectIfMatch,
      deleteR2Object: coldLeasePort.deleteR2Object,
      fn: async (guard) => {
        await guard.verifyStillOwned();
        return 'owned-ok';
      },
    });
    expect(leaseValue).toBe('owned-ok');
    expect(headKeys).toEqual(
      expect.arrayContaining([
        'routing/slugs/orbit.json',
        grantKey,
        `locks/merchants/${merchantId}.json`,
      ])
    );

    // Revalidates via HEAD on warm port instances when an external writer replaces an object between two ETag reads
    await coldSnapshotPort.getR2Object('routing/slugs/orbit.json');
    expect(
      await coldSnapshotPort.getR2ObjectEtag('routing/slugs/orbit.json')
    ).toBe('"etag-slug-seed"');
    store.set('routing/slugs/orbit.json', {
      bytes: new TextEncoder().encode(
        JSON.stringify({ merchantId, merchantSlug: 'orbit', rev: 2 })
      ),
      etag: '"etag-external-v2"',
    });
    expect(
      await coldSnapshotPort.getR2ObjectEtag('routing/slugs/orbit.json')
    ).toBe('"etag-external-v2"');
  });
});
