import { describe, expect, it } from 'vitest';
import type { MerchantData } from '@/hooks/merchant/types';
import { buildSemanticFooterFallbackLinks } from './storefront-semantic-footer-links';

function createMerchant(overrides: Partial<MerchantData> = {}): MerchantData {
  return {
    business_name: 'Ogabassey',
    business_type: 'electronics',
    id: 'merchant-1',
    user_id: 'owner-1',
    ...overrides,
  };
}

describe('buildSemanticFooterFallbackLinks', () => {
  it('returns the core semantic footer links without policy links when merchant is undefined', () => {
    const links = buildSemanticFooterFallbackLinks('/ogabassey', undefined);

    expect(links).toEqual([
      ['About Us', '/about'],
      ['All Products', '/products'],
      ['Swap / Trade-in', '/swap'],
      ['IMEI Checker', '/imei-check'],
      ['Repairs', '/repairs'],
      ['Blog', '/blog'],
      ['Track Order', '/track-order'],
      ['Contact Us', '/contact'],
      ['FAQ', '/faq'],
      ['Terms of Service', '/terms'],
      ['Privacy Policy', '/privacy'],
    ]);
  });

  it('appends publishable Returns, Shipping, and Warranty links before Terms and Privacy', () => {
    const merchant = createMerchant({
      trust_profile: {
        return_policy: { summary: '7-day return window for unopened items.' },
        shipping_policy: { summary: 'Same-day Lagos delivery.' },
        warranty_policy: { summary: '12-month manufacturer warranty.' },
      },
    });

    const links = buildSemanticFooterFallbackLinks(' /ogabassey/ ', merchant);

    expect(links.slice(8)).toEqual([
      ['FAQ', '/faq'],
      ['Returns', '/returns'],
      ['Shipping', '/shipping'],
      ['Warranty', '/warranty'],
      ['Terms of Service', '/terms'],
      ['Privacy Policy', '/privacy'],
    ]);
  });

  it('includes only policies that have publishable content and handles root basePath', () => {
    const merchant = createMerchant({
      trust_profile: {
        return_policy: { summary: '   ' },
        shipping_policy: { regions: ['Lagos'] },
        warranty_policy: null,
      },
    });

    const links = buildSemanticFooterFallbackLinks('/', merchant);
    const paths = links.map(([, path]) => path);

    expect(paths).toContain('/shipping');
    expect(paths).not.toContain('/returns');
    expect(paths).not.toContain('/warranty');
  });
});
