import { describe, expect, it } from 'vitest';
import { expandConfiguredV2ApplicableBrands } from './expand-configured-v2-applicable-brands';
import { getProductGuideBrandAliases } from './product-guide-brand-aliases';

describe('expandConfiguredV2ApplicableBrands', () => {
  it('expands V2 applicable_brands aliases while preserving placeholder brand keys untouched', () => {
    const brandAliases = getProductGuideBrandAliases('playstation-5');

    expect(expandConfiguredV2ApplicableBrands(['sony'], brandAliases)).toEqual([
      'sony',
      'playstation',
    ]);
    expect(
      expandConfiguredV2ApplicableBrands(['generic'], brandAliases)
    ).toEqual(['generic']);
    expect(expandConfiguredV2ApplicableBrands([], brandAliases)).toEqual([]);
  });
});
it('preserves missing inputs and deduplicates expanded aliases', () => {
  const aliases = getProductGuideBrandAliases('playstation-5');
  expect(expandConfiguredV2ApplicableBrands(null, aliases)).toBeNull();
  expect(
    expandConfiguredV2ApplicableBrands(undefined, aliases)
  ).toBeUndefined();
  expect(
    expandConfiguredV2ApplicableBrands(['sony', 'playstation', 'sony'], aliases)
  ).toEqual(['sony', 'playstation']);
});
