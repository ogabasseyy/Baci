import { describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import { buildLlmsText, createLlmsResponse, detectLlmsSurface } from './llms';

const mockGetMerchantByIdentifierOrAlias = vi.fn();

vi.mock('@/lib/get-merchant-by-identifier-or-alias', () => ({
  getMerchantByIdentifierOrAlias: (...args: unknown[]) =>
    mockGetMerchantByIdentifierOrAlias(...args),
}));

const acmeMerchant: CachedMerchant = {
  id: 'merchant-acme',
  business_name: 'Acme Fashion',
  site_title: 'Acme Fashion',
  site_tagline: 'Modern essentials',
  site_description: 'Curated contemporary apparel and footwear.',
  business_type: 'fashion',
  logo_url: '',
  phone: '+2348011111111',
  email: 'founder@personal.example',
  support_email: 'support@acmefashion.example',
  support_phone: '+2348099999999',
  slug: 'acme-fashion',
  business_address: '12 Victoria Island, Lagos',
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

describe('detectLlmsSurface()', () => {
  it('treats the root domain as the platform surface', () => {
    expect(detectLlmsSurface('usebaci.com', 'usebaci.com')).toBe(
      'platform-admin'
    );
  });

  it('treats localhost as the platform surface', () => {
    expect(detectLlmsSurface('localhost:3000', 'usebaci.com')).toBe(
      'platform-admin'
    );
  });

  it('treats merchant domains as storefronts', () => {
    expect(detectLlmsSurface('ogabassey.com', 'usebaci.com')).toBe(
      'merchant-storefront'
    );
  });

  it('resolves strictly from Host and ignores spoofed merchant headers on preview hosts', () => {
    const headers = new Headers({
      'x-merchant-slug': 'ogabassey',
      'x-custom-domain': 'ogabassey.com',
    });

    expect(
      detectLlmsSurface('preview.vercel.app', 'usebaci.com', headers)
    ).toBe('platform-admin');
  });
});

describe('buildLlmsText()', () => {
  it('builds platform-oriented content for the root domain', () => {
    const result = buildLlmsText(
      'usebaci.com',
      'https://usebaci.com',
      false,
      new Headers()
    );

    expect(result).toContain('# Baci Admin');
    expect(result).toContain('https://usebaci.com/dashboard');
    expect(result).toContain('https://usebaci.com/openapi.json');
    expect(result).toContain('## Read-Only Guidance');
  });

  it('builds storefront-oriented content for merchant domains', () => {
    const result = buildLlmsText(
      'ogabassey.com',
      'https://ogabassey.com',
      false,
      new Headers({ 'x-custom-domain': 'ogabassey.com' })
    );

    expect(result).toContain('# Ogabassey');
    expect(result).toContain('https://ogabassey.com/cart');
    expect(result).toContain('https://ogabassey.com/sitemap.xml');
    expect(result).toContain('https://ogabassey.com/repairs');
    expect(result).toContain('https://ogabassey.com/swap');
    expect(result).toContain('https://ogabassey.com/imei-check');
    expect(result).not.toContain('https://ogabassey.com/dashboard');
    expect(result).toContain('## Route Patterns');
    expect(result).toContain(
      '- `/{category}/brands/{brandSlug}`: Brand authority hub with curated model families, price bands, and comparisons'
    );
    expect(result).toContain(
      '- `/{category}/brands/{brandSlug}/families/{familySlug}`: Model family authority hub for a specific product generation'
    );
    expect(result).toContain(
      '- `/{category}/compare/{comparisonSlug}`: Side-by-side product or brand comparison page with structured specs'
    );
    expect(result).toContain(
      '- `/{category}/best-under/{priceBandSlug}`: Budget-segmented buying guide and product rankings'
    );
  });

  it('includes machine-readable commerce links for storefront hosts', () => {
    const result = buildLlmsText(
      'ogabassey.com',
      'https://ogabassey.com',
      true,
      new Headers({ 'x-custom-domain': 'ogabassey.com' })
    );

    expect(result).toContain('## Machine-Readable Commerce');
    expect(result).toContain('https://ogabassey.com/agent-commerce.json');
    expect(result).toContain('Agent Commerce Manifest');
    expect(result).toContain('https://ogabassey.com/agent-trust.json');
    expect(result).toContain('Agent Trust Readiness');
    expect(result).toContain('https://ogabassey.com/feeds/openai.jsonl');
    expect(result).toContain('OpenAI Product Feed');
    expect(result).toContain(
      'https://ogabassey.com/feeds/agent-products.jsonl'
    );
    expect(result).toContain('Current Agent Product Feed');
    expect(result).toContain('https://ogabassey.com/feeds/google-merchant.xml');
    expect(result).toContain('Google Merchant XML Feed');
    expect(result).toContain('https://ogabassey.com/feeds/facebook.xml');
    expect(result).toContain('Facebook Catalog XML Feed');
    expect(result).toContain('https://ogabassey.com/feeds/agent-repairs.jsonl');
    expect(result).toContain('Agent Repairs Feed');
    expect(result).toContain(
      'https://ogabassey.com/feeds/facebook-repairs.xml'
    );
    expect(result).toContain('Facebook Repairs Catalog XML Feed');
    expect(result).not.toContain('/api/feed/openai');
  });

  it('adds expanded guidance in the full variant', () => {
    const result = buildLlmsText(
      'ogabassey.com',
      'https://ogabassey.com',
      true,
      new Headers({ 'x-custom-domain': 'ogabassey.com' })
    );

    expect(result).toContain('Do not trigger live checkout submissions');
    expect(result).toContain('Use the current host as canonical');
  });

  it('builds tenant-specific storefront llms text with support contact and feature-gated links', () => {
    const result = buildLlmsText(
      'acmefashion.example',
      'https://acmefashion.example',
      true,
      new Headers({ 'x-custom-domain': 'acmefashion.example' }),
      acmeMerchant
    );

    expect(result).toContain('# Acme Fashion');
    expect(result).toContain('> Curated contemporary apparel and footwear.');
    expect(result).toContain('- Support email: support@acmefashion.example');
    expect(result).toContain('- Support phone: \\+2348099999999');
    expect(result).not.toContain('founder@personal.example');
    expect(result).not.toContain('# Baci Storefront');
    expect(result).not.toContain('Ogabassey');
    expect(result).not.toContain('/repairs');
    expect(result).not.toContain('/swap');
    expect(result).not.toContain('/imei-check');
    expect(result).not.toContain('/feeds/agent-repairs.jsonl');
    expect(result).not.toContain('https://acmefashion.example/blog');
  });

  it('omits personal account email and phone when support contacts are not configured', () => {
    const personalOnlyMerchant: CachedMerchant = {
      ...acmeMerchant,
      support_email: null,
      support_phone: null,
      business_address: '',
    };

    const result = buildLlmsText(
      'acmefashion.example',
      'https://acmefashion.example',
      false,
      new Headers({ 'x-custom-domain': 'acmefashion.example' }),
      personalOnlyMerchant
    );

    expect(result).not.toContain('founder@personal.example');
    expect(result).not.toContain('2348011111111');
    expect(result).not.toContain('## Support & Contact');
  });

  it('uses the Host header in createLlmsResponse when request.url is an internal localhost URL', async () => {
    mockGetMerchantByIdentifierOrAlias.mockResolvedValueOnce({
      ...acmeMerchant,
      business_name: 'Ogabassey',
      slug: 'ogabassey',
      template_id: 'ogabassey',
      custom_domain: 'ogabassey.com',
    });
    const request = new Request('http://localhost:3000/llms.txt', {
      headers: { host: 'ogabassey.com' },
    });

    const response = await createLlmsResponse(request, false);
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vary')).toBe('Accept');
    expect(body).toContain('# Ogabassey');
    expect(body).toContain('https://ogabassey.com/sitemap.xml');
    expect(body).toContain(
      '- `/{category}/brands/{brandSlug}`: Brand authority hub with curated model families, price bands, and comparisons'
    );
  });

  it('returns retryable 503 on transient lookup failures and 404 when storefront merchant is missing', async () => {
    mockGetMerchantByIdentifierOrAlias.mockRejectedValueOnce(
      new Error('transient db failure')
    );
    const erroredResponse = await createLlmsResponse(
      new Request('https://acmefashion.example/llms.txt', {
        headers: { host: 'acmefashion.example' },
      }),
      false
    );
    expect(erroredResponse.status).toBe(503);
    expect(erroredResponse.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(erroredResponse.headers.get('cdn-cache-control')).toBe('no-store');
    expect(erroredResponse.headers.get('vercel-cdn-cache-control')).toBe(
      'no-store'
    );
    expect(erroredResponse.headers.get('retry-after')).toBe('60');
    expect(erroredResponse.headers.get('x-robots-tag')).toBe('noarchive');
    expect(erroredResponse.headers.get('vary')).toBe('Accept');

    mockGetMerchantByIdentifierOrAlias.mockResolvedValueOnce(null);
    const missingResponse = await createLlmsResponse(
      new Request('https://unknown-store.example/llms.txt', {
        headers: { host: 'unknown-store.example' },
      }),
      false
    );
    expect(missingResponse.status).toBe(404);
    expect(missingResponse.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(missingResponse.headers.get('cdn-cache-control')).toBe('no-store');
  });

  it('resolves the host merchant dynamically in createLlmsResponse', async () => {
    mockGetMerchantByIdentifierOrAlias.mockResolvedValueOnce(acmeMerchant);
    const request = new Request('https://acmefashion.example/llms.txt', {
      headers: { host: 'acmefashion.example' },
    });

    const response = await createLlmsResponse(request, false);
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vary')).toBe('Accept');
    expect(body).toContain('# Acme Fashion');
    expect(body).toContain('support@acmefashion.example');
    expect(body).not.toContain('founder@personal.example');
    expect(body).not.toContain('/repairs');
  });

  it('normalizes comma-joined and www. Host headers identically to agent merchant resolution', async () => {
    mockGetMerchantByIdentifierOrAlias.mockResolvedValue(acmeMerchant);

    const commaHostResponse = await createLlmsResponse(
      new Request('https://usebaci.com/llms.txt', {
        headers: { host: 'acmefashion.example, proxy.internal' },
      }),
      false
    );
    const commaBody = await commaHostResponse.text();
    expect(commaHostResponse.status).toBe(200);
    expect(commaBody).toContain('# Acme Fashion');
    expect(commaBody).toContain('https://acmefashion.example/sitemap.xml');
    expect(commaBody).not.toContain('# Baci Admin');

    const wwwHostResponse = await createLlmsResponse(
      new Request('https://usebaci.com/llms.txt', {
        headers: { host: 'www.acmefashion.example:8443' },
      }),
      false
    );
    const wwwBody = await wwwHostResponse.text();
    expect(wwwHostResponse.status).toBe(200);
    expect(wwwBody).toContain('# Acme Fashion');
    expect(wwwBody).toContain('https://acmefashion.example:8443/sitemap.xml');
  });

  it('preserves http protocol and port for *.localhost tenant hosts in createLlmsResponse', async () => {
    mockGetMerchantByIdentifierOrAlias.mockResolvedValueOnce({
      ...acmeMerchant,
      business_name: 'Ogabassey',
      slug: 'ogabassey',
      template_id: 'ogabassey',
      custom_domain: 'ogabassey.com',
    });

    const response = await createLlmsResponse(
      new Request('http://ogabassey.localhost:3000/llms.txt', {
        headers: { host: 'ogabassey.localhost:3000' },
      }),
      false
    );
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain('# Ogabassey');
    expect(body).toContain('http://ogabassey.localhost:3000/sitemap.xml');
    expect(body).not.toContain('https://ogabassey.localhost:3000');
  });

  it('retains public CDN caching for platform-admin llms.txt on usebaci.com', async () => {
    const response = await createLlmsResponse(
      new Request('https://usebaci.com/llms.txt', {
        headers: { host: 'usebaci.com' },
      }),
      false
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400'
    );
    expect(response.headers.get('vercel-cdn-cache-control')).toBe(
      'public, s-maxage=86400, stale-while-revalidate=86400'
    );
  });

  it('uses RFC 9110 Accept q-values when switching cache headers on platform llms-full.txt', async () => {
    for (const accept of [
      'text/html, text/markdown;q=0',
      'text/markdown;q=0.1, text/html;q=0.9',
    ]) {
      const htmlPreferred = await createLlmsResponse(
        new Request('https://usebaci.com/llms-full.txt', {
          headers: { host: 'usebaci.com', accept },
        }),
        true
      );
      expect(htmlPreferred.headers.get('cache-control')).toBe(
        'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400'
      );
    }

    const markdownPreferred = await createLlmsResponse(
      new Request('https://usebaci.com/llms-full.txt', {
        headers: {
          host: 'usebaci.com',
          accept: 'text/markdown;q=0.9, text/html;q=0.5',
        },
      }),
      true
    );
    expect(markdownPreferred.headers.get('cache-control')).toBe(
      'private, no-store'
    );
    expect(markdownPreferred.headers.get('cdn-cache-control')).toBe('no-store');
  });
});
