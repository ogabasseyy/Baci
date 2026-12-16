import { describe, expect, it } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import { buildStorefrontHomeMarkdown } from '@/lib/llms-markdown-storefront';

const baseMerchant: CachedMerchant = {
  id: 'merchant-1',
  business_name: 'Ogabassey',
  site_title: 'Ogabassey',
  site_tagline: 'Phones, Laptops, Swaps & Pay Small Small',
  site_description: 'Shop new and pre-owned electronics.',
  business_type: 'electronics',
  logo_url: '',
  phone: '+2348000000000',
  email: 'hello@ogabassey.com',
  slug: 'ogabassey',
  business_address: '2 Olaide Tomori Street, Ikeja, Lagos',
  payout_currency: 'NGN',
  is_published: true,
  template_id: 'ogabassey',
  plan_tier: 'pro',
  premium_features: null,
};

describe('buildStorefrontHomeMarkdown lifecycle routes', () => {
  it('surfaces repairs, swap, imei-check, warranty, returns, and about routes for Ogabassey storefronts', () => {
    const home = buildStorefrontHomeMarkdown(
      baseMerchant,
      'https://ogabassey.com'
    );

    expect(home).toContain('https://ogabassey.com/repairs');
    expect(home).toContain('https://ogabassey.com/swap');
    expect(home).toContain('https://ogabassey.com/imei-check');
    expect(home).toContain('https://ogabassey.com/about');
    expect(home).toContain('https://ogabassey.com/warranty');
    expect(home).toContain('https://ogabassey.com/returns');
  });

  it('omits warranty and returns routes for non-ogabassey tenants on the ogabassey template without published policies', () => {
    const home = buildStorefrontHomeMarkdown(
      {
        ...baseMerchant,
        business_name: 'Kano Gadgets',
        slug: 'kano-gadgets',
        template_id: 'ogabassey',
        trust_profile: null,
      },
      'https://kanogadgets.example'
    );

    expect(home).toContain('https://kanogadgets.example/repairs');
    expect(home).toContain('https://kanogadgets.example/swap');
    expect(home).not.toContain('https://kanogadgets.example/warranty');
    expect(home).not.toContain('https://kanogadgets.example/returns');
  });

  it('omits Ogabassey-only utility routes on standard fashion storefronts', () => {
    const home = buildStorefrontHomeMarkdown(
      {
        ...baseMerchant,
        business_name: 'Lagos Fashion',
        business_type: 'fashion',
        slug: 'lagos-fashion',
        template_id: 'minimal-fashion',
        feature_settings: { repairs_catalog_enabled: false },
      },
      'https://lagosfashion.example'
    );

    expect(home).not.toContain('/repairs');
    expect(home).not.toContain('/swap');
    expect(home).not.toContain('/imei-check');
    expect(home).not.toContain('/warranty');
  });
});
