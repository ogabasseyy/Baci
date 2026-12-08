// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { writeMerchantPreviewGrantIndex } from './wfp-preview-grant-index';
import {
  reapBrokerMerchantPreviewsBestEffort,
  reapExpiredMerchantPreviewSnapshots,
} from './wfp-preview-reaper';
import { buildVersionedPreviewHostLabel } from './wfp-routing-retirement';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const SLUG = 'orbit-gadgets';

function makeCasStore() {
  const objects = new Map<string, { bytes: Uint8Array; etag: string }>();
  let seq = 0;
  return {
    objects,
    putR2Object: async (key: string, bytes: Uint8Array) => {
      seq += 1;
      objects.set(key, { bytes, etag: `etag-${seq}` });
    },
    getR2Object: async (key: string) => objects.get(key)?.bytes ?? null,
    getR2ObjectEtag: async (key: string) => objects.get(key)?.etag ?? null,
    putR2ObjectIfMatch: async (
      key: string,
      bytes: Uint8Array,
      _ct: string,
      expectedEtag: string | null
    ) => {
      const cur = objects.get(key) ?? null;
      if (expectedEtag === null) {
        if (cur !== null) return false;
      } else if (!cur || cur.etag !== expectedEtag) {
        return false;
      }
      seq += 1;
      objects.set(key, { bytes, etag: `etag-${seq}` });
      return true;
    },
    deleteR2Object: async (key: string) => {
      objects.delete(key);
    },
  };
}

describe('wfp-preview-reaper retry safety and version-consistent CAS', () => {
  it('keeps grant-index entry and fallback host descriptor until all release keys are deleted so mid-cleanup failures recover on retry', async () => {
    const store = makeCasStore();
    const enc = new TextEncoder();
    const legacyExpiredDigest = 'a'.repeat(64);
    const activeDigest = 'b'.repeat(64);
    const expiredLabel = buildVersionedPreviewHostLabel(
      SLUG,
      legacyExpiredDigest
    );
    const activeLabel = buildVersionedPreviewHostLabel(SLUG, activeDigest);
    const expiredBase = `previews/releases/${MERCHANT_ID}/${legacyExpiredDigest}`;

    // Legacy grant-index entry without expiresAtByDigest — relies on host descriptor fallback
    await store.putR2Object(
      `routing/previews/merchants/${MERCHANT_ID}.json`,
      enc.encode(
        JSON.stringify({
          merchantId: MERCHANT_ID,
          merchantSlug: SLUG,
          activeDigests: [legacyExpiredDigest, activeDigest],
          expiresAtByDigest: {
            [activeDigest]: '2026-06-01T00:00:00.000Z',
          },
        })
      )
    );
    await store.putR2Object(
      `routing/previews/hosts/${expiredLabel}.json`,
      enc.encode(
        JSON.stringify({
          merchantId: MERCHANT_ID,
          buildDigest: legacyExpiredDigest,
          previewExpiresAt: '2026-01-01T00:00:00.000Z',
        })
      )
    );
    await store.putR2Object(
      `routing/previews/hosts/${activeLabel}.json`,
      enc.encode(
        JSON.stringify({
          merchantId: MERCHANT_ID,
          buildDigest: activeDigest,
          previewExpiresAt: '2026-06-01T00:00:00.000Z',
        })
      )
    );
    await store.putR2Object(
      `${expiredBase}/shards/shard-0.json`,
      enc.encode('{"products":[]}')
    );
    await store.putR2Object(
      `${expiredBase}/catalog.json`,
      enc.encode('{"shardCount":1}')
    );
    await store.putR2Object(
      `${expiredBase}/assets/app.js`,
      enc.encode('export {};')
    );
    await store.putR2Object(
      `${expiredBase}/assets-manifest.json`,
      enc.encode(
        JSON.stringify({ assetKeys: [`${expiredBase}/assets/app.js`] })
      )
    );

    // Fail partway through deleting assets/app.js on attempt 1
    let failOnce = true;
    await expect(
      reapExpiredMerchantPreviewSnapshots({
        merchantId: MERCHANT_ID,
        merchantSlug: SLUG,
        nowMs: Date.parse('2026-02-01T00:00:00.000Z'),
        getR2Object: store.getR2Object,
        getR2ObjectEtag: store.getR2ObjectEtag,
        putR2ObjectIfMatch: store.putR2ObjectIfMatch,
        deleteR2Object: async (key) => {
          if (failOnce && key === `${expiredBase}/assets/app.js`) {
            failOnce = false;
            throw new Error('R2_TRANSIENT_DELETE_ERROR');
          }
          await store.deleteR2Object(key);
        },
      })
    ).rejects.toThrow('R2_TRANSIENT_DELETE_ERROR');

    // Host descriptor and grant-index entry still exist so retry re-discovers fallback expiry and finishes cleanup
    expect(
      store.objects.has(`routing/previews/hosts/${expiredLabel}.json`)
    ).toBe(true);

    const recovered = await reapExpiredMerchantPreviewSnapshots({
      merchantId: MERCHANT_ID,
      merchantSlug: SLUG,
      nowMs: Date.parse('2026-02-01T00:00:00.000Z'),
      getR2Object: store.getR2Object,
      getR2ObjectEtag: store.getR2ObjectEtag,
      putR2ObjectIfMatch: store.putR2ObjectIfMatch,
      deleteR2Object: store.deleteR2Object,
    });
    expect(recovered.reapedDigests).toEqual([legacyExpiredDigest]);
    for (const k of [
      `${expiredBase}/shards/shard-0.json`,
      `${expiredBase}/catalog.json`,
      `${expiredBase}/assets/app.js`,
      `${expiredBase}/assets-manifest.json`,
      `routing/previews/hosts/${expiredLabel}.json`,
    ]) {
      expect(store.objects.has(k)).toBe(false);
    }
    expect(
      store.objects.has(`routing/previews/hosts/${activeLabel}.json`)
    ).toBe(true);
  });

  it('retries when grant-index ETag advances mid-read so concurrent preview deploys are never dropped, and logs best-effort errors', async () => {
    const store = makeCasStore();
    const enc = new TextEncoder();
    const expiredDigest = 'c'.repeat(64);
    const concurrentDigest = 'd'.repeat(64);

    await writeMerchantPreviewGrantIndex({
      merchantId: MERCHANT_ID,
      merchantSlug: SLUG,
      buildDigest: expiredDigest,
      previewExpiresAt: '2026-01-01T00:00:00.000Z',
      nowMs: Date.parse('2025-12-31T00:00:00.000Z'),
      getR2Object: store.getR2Object,
      getR2ObjectEtag: store.getR2ObjectEtag,
      putR2ObjectIfMatch: store.putR2ObjectIfMatch,
    });

    // Inject a concurrent writer advancing the grant index between getR2Object and the second getR2ObjectEtag check
    let injectedConcurrentDeploy = false;
    let bodyReads = 0;
    const reaped = await reapExpiredMerchantPreviewSnapshots({
      merchantId: MERCHANT_ID,
      merchantSlug: SLUG,
      nowMs: Date.parse('2026-01-02T00:00:00.000Z'),
      getR2Object: async (key) => {
        const bytes = await store.getR2Object(key);
        if (key.endsWith(`${MERCHANT_ID}.json`)) {
          bodyReads += 1;
          // bodyReads === 2 is the first CAS attempt's curBytes read (after initial probe)
          if (bodyReads === 2 && !injectedConcurrentDeploy) {
            injectedConcurrentDeploy = true;
            await writeMerchantPreviewGrantIndex({
              merchantId: MERCHANT_ID,
              merchantSlug: SLUG,
              buildDigest: concurrentDigest,
              previewExpiresAt: '2026-05-01T00:00:00.000Z',
              nowMs: Date.parse('2026-01-02T00:00:00.000Z'),
              getR2Object: store.getR2Object,
              getR2ObjectEtag: store.getR2ObjectEtag,
              putR2ObjectIfMatch: store.putR2ObjectIfMatch,
            });
          }
        }
        return bytes;
      },
      getR2ObjectEtag: store.getR2ObjectEtag,
      putR2ObjectIfMatch: store.putR2ObjectIfMatch,
      deleteR2Object: store.deleteR2Object,
    });
    expect(reaped.reapedDigests).toEqual([expiredDigest]);

    const finalGrantBytes = await store.getR2Object(
      `routing/previews/merchants/${MERCHANT_ID}.json`
    );
    const finalGrant = JSON.parse(
      new TextDecoder().decode(finalGrantBytes ?? enc.encode('{}'))
    ) as { activeDigests: string[] };
    expect(finalGrant.activeDigests).toEqual([concurrentDigest]);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await reapBrokerMerchantPreviewsBestEffort({}, MERCHANT_ID, SLUG);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('"event":"wfp_preview_reap_failed"')
      );
    } finally {
      warnSpy.mockRestore();
    }

    // Also retries when initial grant-index ETag is null and two concurrent writers create + advance the grant before expectedEtag is read
    const coldStore = makeCasStore();
    const writer1Digest = '1'.repeat(64);
    const writer2Digest = '2'.repeat(64);
    const writer3Digest = '3'.repeat(64);
    let racedColdCreate = false;
    await writeMerchantPreviewGrantIndex({
      merchantId: MERCHANT_ID,
      merchantSlug: SLUG,
      buildDigest: writer3Digest,
      getR2Object: async (key) => {
        if (!racedColdCreate) {
          racedColdCreate = true;
          // Writer 1 creates [writer1Digest] just before Writer 3 reads priorGrantBytes
          await writeMerchantPreviewGrantIndex({
            merchantId: MERCHANT_ID,
            merchantSlug: SLUG,
            buildDigest: writer1Digest,
            getR2Object: coldStore.getR2Object,
            getR2ObjectEtag: coldStore.getR2ObjectEtag,
            putR2ObjectIfMatch: coldStore.putR2ObjectIfMatch,
          });
          const staleBytes = await coldStore.getR2Object(key);
          // Writer 2 advances grant to [writer2Digest, writer1Digest] before Writer 3 checks expectedEtag
          await writeMerchantPreviewGrantIndex({
            merchantId: MERCHANT_ID,
            merchantSlug: SLUG,
            buildDigest: writer2Digest,
            getR2Object: coldStore.getR2Object,
            getR2ObjectEtag: coldStore.getR2ObjectEtag,
            putR2ObjectIfMatch: coldStore.putR2ObjectIfMatch,
          });
          return staleBytes;
        }
        return coldStore.getR2Object(key);
      },
      getR2ObjectEtag: coldStore.getR2ObjectEtag,
      putR2ObjectIfMatch: coldStore.putR2ObjectIfMatch,
    });
    const coldGrantBytes = await coldStore.getR2Object(
      `routing/previews/merchants/${MERCHANT_ID}.json`
    );
    const coldGrant = JSON.parse(
      new TextDecoder().decode(coldGrantBytes ?? enc.encode('{}'))
    ) as { activeDigests: string[] };
    expect(coldGrant.activeDigests).toEqual([
      writer3Digest,
      writer2Digest,
      writer1Digest,
    ]);
  });
});
