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

describe('GET /llms.txt', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMerchantByIdentifierOrAlias.mockResolvedValue(ogabasseyMerchant);
  });

  it('returns platform content on the root domain', async () => {
    const response = await GET(new Request('https://usebaci.com/llms.txt'));
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/markdown');
    expect(response.headers.get('vary')).toBe('Accept');
    expect(body).toContain('# Baci Admin');
    expect(body).toContain('## Authenticated');
    expect(body).toContain('/index.html.md');
  });

  it('returns storefront content when merchant headers are present', async () => {
    const response = await GET(
      new Request('https://preview.vercel.app/llms.txt', {
        headers: {
          'x-merchant-slug': 'ogabassey',
        },
      })
    );
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('vary')).toBe('Accept');
    expect(body).toContain('# Ogabassey');
    expect(body).toContain('/cart');
    expect(body).toContain('## Read-Only Guidance');
    expect(body).toContain('/about.md');
  });
});
