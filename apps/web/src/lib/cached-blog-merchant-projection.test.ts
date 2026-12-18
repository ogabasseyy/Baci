import { describe, expect, it } from 'vitest';
import { projectCachedBlogMerchant } from '@/lib/cached-blog-merchant-projection';
import type { CachedMerchant } from '@/lib/cached-data';

const baseMerchant = {
  id: 'merchant-1',
  business_name: 'OgaBassey',
  slug: 'ogabassey',
  logo_url: 'https://cdn.example.com/logo.png',
  custom_domain: 'ogabassey.com',
  country: 'NG',
  payout_currency: 'NGN',
  template_id: 'ogabassey',
  social_media: { instagram: 'https://instagram.com/ogabassey' },
  is_published: false,
} as unknown as CachedMerchant;

describe('projectCachedBlogMerchant', () => {
  it('projects post merchant fields including payout_currency and publication status', () => {
    expect(projectCachedBlogMerchant(baseMerchant, 'post')).toEqual({
      id: 'merchant-1',
      business_name: 'OgaBassey',
      slug: 'ogabassey',
      logo_url: 'https://cdn.example.com/logo.png',
      custom_domain: 'ogabassey.com',
      country: 'NG',
      payout_currency: 'NGN',
      social_media: { instagram: 'https://instagram.com/ogabassey' },
      is_published: false,
    });
  });

  it('projects listing merchant fields including template_id without leaking payout_currency', () => {
    const projected = projectCachedBlogMerchant(baseMerchant, 'listing');
    expect(projected).toEqual({
      id: 'merchant-1',
      business_name: 'OgaBassey',
      slug: 'ogabassey',
      logo_url: 'https://cdn.example.com/logo.png',
      template_id: 'ogabassey',
      custom_domain: 'ogabassey.com',
      country: 'NG',
      social_media: { instagram: 'https://instagram.com/ogabassey' },
      is_published: false,
    });
    expect(projected).not.toHaveProperty('payout_currency');
  });

  it('projects author merchant fields and omits is_published when not boolean', () => {
    const merchantWithoutPublishFlag = {
      ...baseMerchant,
      is_published: undefined,
    } as unknown as CachedMerchant;

    const projected = projectCachedBlogMerchant(
      merchantWithoutPublishFlag,
      'author'
    );
    expect(projected).toEqual({
      id: 'merchant-1',
      business_name: 'OgaBassey',
      slug: 'ogabassey',
      logo_url: 'https://cdn.example.com/logo.png',
      custom_domain: 'ogabassey.com',
    });
    expect(projected).not.toHaveProperty('is_published');
  });
});
