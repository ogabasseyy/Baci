import { describe, expect, it } from 'vitest';
import { remapReservedCatalogAssetId } from './remap-catalog-asset-id';

describe('remapReservedCatalogAssetId', () => {
  it('leaves non-catalog asset IDs unchanged', () => {
    expect(remapReservedCatalogAssetId('merchant-hero', new Set())).toBe(
      'merchant-hero'
    );
  });

  it('deterministically remaps reserved IDs and skips occupied suffixes', () => {
    const id = 'catalog-product-hero';
    const base = remapReservedCatalogAssetId(id, new Set());
    expect(base).toMatch(/^m-catprod-[a-f0-9]{16}$/);
    expect(remapReservedCatalogAssetId(id, new Set())).toBe(base);
    expect(remapReservedCatalogAssetId(id, new Set([base, `${base}-2`]))).toBe(
      `${base}-3`
    );
  });
});
