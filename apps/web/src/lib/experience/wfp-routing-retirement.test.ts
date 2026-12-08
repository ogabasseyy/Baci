// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  buildPreviewKeysToRetire,
  buildVersionedPreviewHostLabel,
  retirePublishedRoutingDescriptors,
} from './wfp-routing-retirement';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const DIGEST = 'a'.repeat(64);

describe('wfp-routing-retirement', () => {
  it('builds <=63-char versioned preview labels and expands sharded preview catalog keys', async () => {
    expect(buildVersionedPreviewHostLabel('orbit', DIGEST)).toBe(
      `orbit--${'a'.repeat(12)}`
    );
    const longSlug = 'very-long-merchant-slug-exceeding-forty-nine-chars-limit';
    const hashedLabel = buildVersionedPreviewHostLabel(longSlug, DIGEST);
    expect(hashedLabel.length).toBeLessThanOrEqual(63);
    expect(hashedLabel.endsWith(`--${'a'.repeat(12)}`)).toBe(true);

    const keys = await buildPreviewKeysToRetire(
      MERCHANT_ID,
      'orbit',
      [DIGEST, 'not-a-digest'],
      async (key) => {
        if (key.endsWith('/catalog.json')) {
          return new TextEncoder().encode(JSON.stringify({ shardCount: 2 }));
        }
        if (key.endsWith('/assets-manifest.json')) {
          return new TextEncoder().encode(
            JSON.stringify({
              assetKeys: [
                `previews/releases/${MERCHANT_ID}/${DIGEST}/assets/client.111111111111.js`,
                `previews/releases/${MERCHANT_ID}/${DIGEST}/assets/declared/hero`,
                'previews/releases/other-merchant/ignored/assets/evil.js',
              ],
            })
          );
        }
        return null;
      }
    );
    expect(keys).toEqual([
      `routing/previews/hosts/orbit--${'a'.repeat(12)}.json`,
      `previews/releases/${MERCHANT_ID}/${DIGEST}/shards/shard-0.json`,
      `previews/releases/${MERCHANT_ID}/${DIGEST}/shards/shard-1.json`,
      `previews/releases/${MERCHANT_ID}/${DIGEST}/catalog.json`,
      `previews/releases/${MERCHANT_ID}/${DIGEST}/assets/client.111111111111.js`,
      `previews/releases/${MERCHANT_ID}/${DIGEST}/assets/declared/hero`,
      `previews/releases/${MERCHANT_ID}/${DIGEST}/assets-manifest.json`,
    ]);
  });

  it('retires domain/preview keys before slugKey, restores snapshots in reverse on audit failure, and reports incomplete rollback', async () => {
    const enc = new TextEncoder();
    const store = new Map<string, Uint8Array>([
      ['routing/domains/shop.orbit.example.json', enc.encode('{"d":1}')],
      [
        'routing/previews/hosts/orbit--aaaaaaaaaaaa.json',
        enc.encode('{"p":1}'),
      ],
      ['routing/slugs/orbit.json', enc.encode('{"s":1}')],
    ]);
    const deletedOrder: string[] = [];
    const restoredOrder: string[] = [];

    await expect(
      retirePublishedRoutingDescriptors({
        slugKey: 'routing/slugs/orbit.json',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit',
        brokerAuditToken: 'b'.repeat(32),
        domainsToRetire: ['shop.orbit.example'],
        previewKeysToRetire: [
          'routing/previews/hosts/orbit--aaaaaaaaaaaa.json',
        ],
        getR2Object: async (k) => store.get(k) ?? null,
        putR2Object: async (k, b) => {
          restoredOrder.push(k);
          store.set(k, b);
        },
        deleteR2Object: async (k) => {
          deletedOrder.push(k);
          store.delete(k);
        },
        insertAuditRow: async (row) => {
          expect(row.changes).not.toHaveProperty('brokerToken');
          return { error: { message: 'audit down' } };
        },
      })
    ).rejects.toThrow('WFP_AUDIT_LOG_WRITE_FAILED');

    expect(deletedOrder).toEqual([
      'routing/domains/shop.orbit.example.json',
      'routing/previews/hosts/orbit--aaaaaaaaaaaa.json',
      'routing/slugs/orbit.json',
    ]);
    expect(restoredOrder).toEqual([
      'routing/slugs/orbit.json',
      'routing/previews/hosts/orbit--aaaaaaaaaaaa.json',
      'routing/domains/shop.orbit.example.json',
    ]);
    expect(store.size).toBe(3);

    const markers = new Map<string, Uint8Array>();
    await expect(
      retirePublishedRoutingDescriptors({
        slugKey: 'routing/slugs/orbit.json',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit',
        domainsToRetire: ['shop.orbit.example'],
        getR2Object: async (k) => store.get(k) ?? null,
        putR2Object: async (k, b) => {
          if (k === 'routing/slugs/orbit.json') {
            throw new Error('restore failed');
          }
          markers.set(k, b);
        },
        deleteR2Object: async (k) => {
          store.delete(k);
        },
        insertAuditRow: async (row) => {
          expect(row.changes).not.toHaveProperty('brokerToken');
          return { error: { message: 'audit down' } };
        },
      })
    ).rejects.toThrow(
      'WFP_UNPUBLISH_ROLLBACK_INCOMPLETE:routing/slugs/orbit.json'
    );
    expect(
      markers.has(`reconciliation/unpublish/${MERCHANT_ID}/orbit.json`)
    ).toBe(true);
  });

  it('restores already-deleted R2 descriptors in reverse when slug deletion fails mid-way', async () => {
    const enc = new TextEncoder();
    const store = new Map<string, Uint8Array>([
      ['routing/domains/shop.orbit.example.json', enc.encode('{"d":1}')],
      ['routing/slugs/orbit.json', enc.encode('{"s":1}')],
    ]);
    await expect(
      retirePublishedRoutingDescriptors({
        slugKey: 'routing/slugs/orbit.json',
        actorUserId: ACTOR_ID,
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit',
        domainsToRetire: ['shop.orbit.example'],
        getR2Object: async (k) => store.get(k) ?? null,
        putR2Object: async (k, b) => {
          store.set(k, b);
        },
        deleteR2Object: async (k) => {
          if (k === 'routing/slugs/orbit.json') {
            throw new Error('slug delete timeout');
          }
          store.delete(k);
        },
        insertAuditRow: async () => ({ error: { message: 'audit also down' } }),
      })
    ).rejects.toThrow('WFP_UNPUBLISH_AND_AUDIT_FAILED');
    expect(store.has('routing/domains/shop.orbit.example.json')).toBe(true);
    expect(store.has('routing/slugs/orbit.json')).toBe(true);
  });
});
