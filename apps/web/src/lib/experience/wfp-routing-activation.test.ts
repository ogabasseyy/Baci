// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { activatePromotedRoutingDescriptors } from './wfp-routing-activation';

describe('activatePromotedRoutingDescriptors', () => {
  it('deletes newly created domainKey on slug failure only when snapshot proved absence, and restores existing bytes otherwise', async () => {
    const enc = new TextEncoder();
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
    expect(store.has('routing/domains/existing.orbit.example.json')).toBe(true);
  });
});
