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

describe('GET /.well-known/llms-full.txt', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMerchantByIdentifierOrAlias.mockResolvedValue(ogabasseyMerchant);
  });

  it('returns the same storefront-oriented expanded content', async () => {
    const response = await GET(
      new Request('https://ogabassey.com/.well-known/llms-full.txt', {
        headers: {
          'x-custom-domain': 'ogabassey.com',
        },
      })
    );
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain('# Ogabassey');
    expect(body).toContain('## Route Patterns');
    expect(response.headers.get('vary')).toBe('Accept');
  });
});
