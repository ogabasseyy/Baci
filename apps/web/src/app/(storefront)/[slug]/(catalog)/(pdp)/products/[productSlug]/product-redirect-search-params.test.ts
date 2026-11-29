import { describe, expect, it } from 'vitest';
import { STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM } from '@/config/storefront-metadata-cache-bots';
import { buildProductRedirectSearchParams } from './product-redirect-search-params';

describe('buildProductRedirectSearchParams', () => {
  it('always removes the internal metadata cache bucket query key', () => {
    const params = buildProductRedirectSearchParams({
      [STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM]: 'bot-a',
      utm_source: 'google',
      tags: ['a', 'b'],
      ignored: undefined,
    });

    expect(params.toString()).toBe('utm_source=google&tags=a&tags=b');
  });

  it('strips recognized and legacy variant selection keys when requested', () => {
    const params = buildProductRedirectSearchParams(
      {
        storage: '256GB',
        selectedoptions: 'x',
        variantId: '123',
        utm_medium: 'cpc',
      },
      ['storage']
    );

    expect(params.toString()).toBe('utm_medium=cpc');
  });
});
