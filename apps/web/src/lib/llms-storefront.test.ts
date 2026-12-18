import { describe, expect, it } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import { buildStorefrontLlms, formatLlmsLinkList } from './llms-storefront';

const baseMerchant: CachedMerchant = {
  id: 'merchant-1',
  business_name: 'Kano Tech Hub',
  site_title: 'Kano Tech Hub',
  site_tagline: 'Verified electronics',
  site_description: 'Phones and laptops across northern Nigeria.',
  business_type: 'fashion',
  logo_url: '',
  phone: '+2348011111111',
  email: 'owner@personal.example',
  support_email: 'help@kanotech.example',
  support_phone: '+2348099999999',
  slug: 'kano-tech',
  business_address: '14 Zoo Road, Kano',
  payout_currency: 'NGN',
  is_published: true,
  template_id: 'minimal-fashion',
  plan_tier: 'pro',
  premium_features: null,
  feature_settings: {
    blog_enabled: false,
    repairs_catalog_enabled: false,
  },
};

describe('llms-storefront', () => {
  it('formats markdown link lists against the storefront base URL', () => {
    expect(
      formatLlmsLinkList('https://kanotech.example', [
        { title: 'Home', path: '/', note: 'Main page' },
      ])
    ).toEqual(['- [Home](https://kanotech.example/): Main page']);
  });

  it('prefers llms_summary, emits only support contact details, and omits disabled blog/repairs links', () => {
    const output = buildStorefrontLlms(
      'https://kanotech.example',
      true,
      'kanotech.example',
      {
        ...baseMerchant,
        storefront_brand_settings: {
          llms_summary: 'Official Kano Tech Hub catalog summary.',
        },
      }
    );

    expect(output).toContain('# Kano Tech Hub');
    expect(output).toContain('> Official Kano Tech Hub catalog summary.');
    expect(output).toContain('- Support email: help@kanotech.example');
    expect(output).not.toContain('owner@personal.example');
    expect(output).not.toContain('2348011111111');
    expect(output).not.toContain('/blog');
    expect(output).not.toContain('/repairs');
    expect(output).not.toContain('/swap');
  });

  it('includes repairs and Ogabassey utility links when enabled on an Ogabassey template storefront', () => {
    const output = buildStorefrontLlms(
      'https://ogabassey.com',
      false,
      'ogabassey.com',
      {
        ...baseMerchant,
        business_name: 'Ogabassey',
        slug: 'ogabassey',
        template_id: 'ogabassey',
        feature_settings: {
          blog_enabled: true,
          google_place_id: 'ChIJychoUsKNOxARHWCwVgvx670',
          google_reviews_enabled: true,
          repairs_catalog_enabled: true,
        },
      }
    );

    expect(output).toContain('# Ogabassey');
    expect(output).toContain('https://ogabassey.com/repairs');
    expect(output).toContain('https://ogabassey.com/swap');
    expect(output).toContain('https://ogabassey.com/imei-check');
    expect(output).toContain('https://ogabassey.com/feeds/agent-repairs.jsonl');
    expect(output).toContain(
      'Public customer reviews (Google Maps): https://www.google.com/maps/search/?api=1&query=Ogabassey&query_place_id=ChIJychoUsKNOxARHWCwVgvx670'
    );
  });
});
