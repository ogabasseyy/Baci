import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import { GET } from './route';

const mockGetMerchantByIdentifierOrAlias = vi.fn();

vi.mock('@/lib/get-merchant-by-identifier-or-alias', () => ({
  getMerchantByIdentifierOrAlias: (...args: unknown[]) =>
    mockGetMerchantByIdentifierOrAlias(...args),
}));

const ogabasseyMerchant = {
  id: 'merchant-ogabassey',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  template_id: 'ogabassey',
  custom_domain: 'ogabassey.com',
  is_published: true,
} as CachedMerchant;

describe('GET /llms-full.txt', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMerchantByIdentifierOrAlias.mockResolvedValue(ogabasseyMerchant);
  });

  it('returns expanded platform guidance', async () => {
    const response = await GET(
      new Request('https://usebaci.com/llms-full.txt')
    );
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain('# Baci Admin');
    expect(body).toContain('Authenticated routes such as `/dashboard`');
    expect(body).toContain('/.well-known/llms.txt');
    expect(body).toContain('/pricing.md');
    expect(response.headers.get('cache-control')).toContain('public');
    expect(response.headers.get('vary')).toBe('Accept');
  });

  it('keeps negotiated Markdown out of the public page cache', async () => {
    const response = await GET(
      new Request('https://ogabassey.com/', {
        headers: { accept: 'text/html, text/markdown' },
      })
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vary')).toBe('Accept');
  });

  it('returns expanded storefront guidance', async () => {
    const response = await GET(
      new Request('https://ogabassey.com/llms-full.txt', {
        headers: {
          'x-custom-domain': 'ogabassey.com',
        },
      })
    );
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain('# Ogabassey');
    expect(body).toContain('Do not trigger live checkout submissions');
    expect(body).toContain('Use the current host as canonical');
    expect(body).toContain('/faq.md');
  });
});
