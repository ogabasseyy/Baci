import { describe, expect, it } from 'vitest';
import { CONTENT_CLUSTER_SUPPORT } from '@/config/storefront-content-clusters';
import { getProductGuideBrandAliases } from './product-guide-brand-aliases';

describe('getProductGuideBrandAliases', () => {
  it('returns an empty map for unsupported category slugs', () => {
    expect(getProductGuideBrandAliases('unknown-category')).toEqual({});
  });

  it('enriches PDP brand aliases without mutating pinned CONTENT_CLUSTER_SUPPORT.brandTokens', () => {
    const laptopAliases = getProductGuideBrandAliases('laptops');
    expect(laptopAliases.microsoft).toEqual(['microsoft', 'surface']);
    expect(laptopAliases.hp).toContain('probook');
    expect(laptopAliases.hp).toContain('spectre');
    expect(laptopAliases.hp).toContain('envy');
    expect(laptopAliases.dell).toContain('precision');
    expect(laptopAliases.asus).toContain('zephyrus');

    // Global CONTENT_CLUSTER_SUPPORT stays untouched so getProductModelIdentifiers
    // never strips model-line tokens out of product model phrases.
    expect(CONTENT_CLUSTER_SUPPORT.laptops.brandTokens).not.toHaveProperty(
      'microsoft'
    );
    expect(CONTENT_CLUSTER_SUPPORT.laptops.brandTokens.hp).not.toContain(
      'probook'
    );
    expect(CONTENT_CLUSTER_SUPPORT.laptops.brandTokens.asus).not.toContain(
      'zephyrus'
    );
  });

  it('adds Google/Pixel and Surface aliases on tablets and DualSense on playstation-5', () => {
    const tabletAliases = getProductGuideBrandAliases('tablets');
    expect(tabletAliases.google).toEqual(['google', 'pixel', 'pixel tablet']);
    expect(tabletAliases.microsoft).toEqual(['microsoft', 'surface']);

    const ps5Aliases = getProductGuideBrandAliases('playstation-5');
    expect(ps5Aliases.playstation).toContain('dualsense');
    expect(
      CONTENT_CLUSTER_SUPPORT['playstation-5'].brandTokens.playstation
    ).not.toContain('dualsense');
  });
});
