import { describe, expect, it } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import {
  buildMerchantIntro,
  buildStorefrontAboutMarkdown,
  resolvePublicSupportEmail,
  resolvePublicSupportPhone,
} from './llms-markdown-storefront-about';

const baseMerchant: CachedMerchant = {
  id: 'merchant-1',
  business_name: 'Kano Tech Hub',
  site_title: 'Kano Tech Hub',
  site_tagline: 'Verified electronics',
  site_description: 'Phones and laptops in Kano.',
  business_type: 'electronics',
  logo_url: '',
  phone: '+2348011111111',
  email: 'founder@personal.example',
  support_email: 'support@kanotech.example',
  support_phone: '+2348099999999',
  slug: 'kano-tech',
  business_address: '14 Zoo Road, Kano',
  payout_currency: 'NGN',
  is_published: true,
  template_id: 'ogabassey',
  plan_tier: 'pro',
  premium_features: null,
};

describe('llms-markdown-storefront-about', () => {
  it('exposes only dedicated support contacts and never falls back to personal email/phone', () => {
    expect(resolvePublicSupportEmail(baseMerchant)).toBe(
      'support@kanotech.example'
    );
    expect(resolvePublicSupportPhone(baseMerchant)).toBe('\\+2348099999999');

    const intro = buildMerchantIntro(
      { ...baseMerchant, support_email: null, support_phone: null },
      'https://kanotech.example'
    ).join('\n');
    expect(intro).not.toContain('founder@personal.example');
    expect(intro).not.toContain('2348011111111');
  });

  it('scopes Ogabassey About fallback copy strictly to the ogabassey slug', () => {
    const thirdParty = buildStorefrontAboutMarkdown(
      {
        ...baseMerchant,
        business_address: '',
        about_page: undefined,
        pages: undefined,
      },
      'https://kanotech.example'
    );
    expect(thirdParty).toContain('Phones and laptops in Kano.');
    expect(thirdParty).not.toContain('Lagos, Nigeria');
    expect(thirdParty).not.toContain('Bridging the digital divide');
    expect(thirdParty).not.toContain('## Values');

    const ogabassey = buildStorefrontAboutMarkdown(
      {
        ...baseMerchant,
        business_name: 'Ogabassey',
        slug: 'ogabassey',
        business_address: '',
        about_page: undefined,
        pages: undefined,
      },
      'https://ogabassey.com'
    );
    expect(ogabassey).toContain('Bridging the digital divide');
    expect(ogabassey).toContain('Lagos, Nigeria');
    expect(ogabassey).toContain('## Values');
  });
});
