// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { activatePromotedRoutingDescriptors } from './wfp-routing-activation';

describe('activatePromotedRoutingDescriptors', () => {
  it('deletes newly created domainKey on slug failure only when snapshot proved absence, and retains failed superseded-domain cleanup for retries', async () => {
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    const store = new Map<string, Uint8Array>();

    // 1. Snapshot proves domainKey was absent -> deletes domainKey on slug-write failure
    await expect(
      activatePromotedRoutingDescriptors({
        slugKey: 'routing/slugs/orbit.json',
        effectiveDomain: 'new.orbit.example',
        previousR2Domain: null,
        descriptor: { buildDigest: 'next' },
        getR2Object: async (k) => store.get(k) ?? null,
        putR2Object: async (k, v) => {
          store.set(k, v);
        },
        deleteR2Object: async (k) => {
          store.delete(k);
        },
        writeJsonObject: async (k, v) => {
          if (k === 'routing/slugs/orbit.json') {
            throw new Error('slug write failed');
          }
          store.set(k, enc.encode(JSON.stringify(v)));
        },
      })
    ).rejects.toThrow('slug write failed');
    expect(store.has('routing/domains/new.orbit.example.json')).toBe(false);

    // 2. Without getR2Object snapshot -> never deletes live domainKey on slug-write failure
    const deleteSpy = vi.fn(async () => {});
    await expect(
      activatePromotedRoutingDescriptors({
        slugKey: 'routing/slugs/orbit.json',
        effectiveDomain: 'existing.orbit.example',
        previousR2Domain: null,
        descriptor: { buildDigest: 'next' },
        putR2Object: async (k, v) => {
          store.set(k, v);
        },
        deleteR2Object: deleteSpy,
        writeJsonObject: async (k, v) => {
          if (k === 'routing/slugs/orbit.json') {
            throw new Error('slug write failed');
          }
          store.set(k, enc.encode(JSON.stringify(v)));
        },
      })
    ).rejects.toThrow('slug write failed');
    expect(deleteSpy).not.toHaveBeenCalled();

    // 3. Domain switch A -> B where deleting A fails once persists pendingSupersededDomains so retry deletes A
    store.set(
      'routing/domains/a.orbit.example.json',
      enc.encode('{"old":true}')
    );
    let failOldDelete = true;
    await expect(
      activatePromotedRoutingDescriptors({
        slugKey: 'routing/slugs/orbit.json',
        effectiveDomain: 'b.orbit.example',
        previousR2Domain: 'a.orbit.example',
        descriptor: { customDomain: 'b.orbit.example', buildDigest: 'v2' },
        getR2Object: async (k) => store.get(k) ?? null,
        putR2Object: async (k, v) => {
          store.set(k, v);
        },
        deleteR2Object: async (k) => {
          if (failOldDelete && k === 'routing/domains/a.orbit.example.json') {
            failOldDelete = false;
            throw new Error('R2 delete failed');
          }
          store.delete(k);
        },
        writeJsonObject: async (k, v) => {
          store.set(k, enc.encode(JSON.stringify(v)));
        },
      })
    ).rejects.toThrow('R2 delete failed');
    const savedSlug = JSON.parse(
      dec.decode(store.get('routing/slugs/orbit.json'))
    ) as { pendingSupersededDomains?: string[] };
    expect(savedSlug.pendingSupersededDomains).toEqual(['a.orbit.example']);

    // Retry reads pendingSupersededDomains from slugKey even though previousR2Domain is now b.orbit.example
    await activatePromotedRoutingDescriptors({
      slugKey: 'routing/slugs/orbit.json',
      effectiveDomain: 'b.orbit.example',
      previousR2Domain: 'b.orbit.example',
      pendingSupersededDomains: savedSlug.pendingSupersededDomains,
      descriptor: { customDomain: 'b.orbit.example', buildDigest: 'v2' },
      getR2Object: async (k) => store.get(k) ?? null,
      putR2Object: async (k, v) => {
        store.set(k, v);
      },
      deleteR2Object: async (k) => {
        store.delete(k);
      },
      writeJsonObject: async (k, v) => {
        store.set(k, enc.encode(JSON.stringify(v)));
      },
    });
    expect(store.has('routing/domains/a.orbit.example.json')).toBe(false);
    const cleanedSlug = JSON.parse(
      dec.decode(store.get('routing/slugs/orbit.json'))
    ) as Record<string, unknown>;
    expect(cleanedSlug.pendingSupersededDomains).toBeUndefined();

    // 4. Multi-domain promotion writes descriptors for both primary and secondary domains with host-matching customDomain
    const multiKeys = await activatePromotedRoutingDescriptors({
      slugKey: 'routing/slugs/orbit.json',
      effectiveDomain: 'orbit.example',
      effectiveDomains: ['orbit.example', 'shop.orbit.example'],
      previousR2Domain: 'b.orbit.example',
      descriptor: { customDomain: 'orbit.example', buildDigest: 'v3' },
      getR2Object: async (k) => store.get(k) ?? null,
      putR2Object: async (k, v) => {
        store.set(k, v);
      },
      deleteR2Object: async (k) => {
        store.delete(k);
      },
      writeJsonObject: async (k, v) => {
        store.set(k, enc.encode(JSON.stringify(v)));
      },
    });
    expect(multiKeys).toEqual([
      'routing/domains/orbit.example.json',
      'routing/domains/shop.orbit.example.json',
      'routing/slugs/orbit.json',
    ]);
    expect(store.has('routing/domains/b.orbit.example.json')).toBe(false);
    expect(
      JSON.parse(
        dec.decode(store.get('routing/domains/shop.orbit.example.json'))
      )
    ).toMatchObject({ customDomain: 'shop.orbit.example', buildDigest: 'v3' });
  });
});
