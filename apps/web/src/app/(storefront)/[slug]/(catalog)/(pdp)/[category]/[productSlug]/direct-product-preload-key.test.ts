import { describe, expect, it } from 'vitest';
import { getDirectProductPreloadKey } from './direct-product-preload-key';

describe('getDirectProductPreloadKey', () => {
  it('prefixes the resolved image URL consistently for deduplication', () => {
    expect(
      getDirectProductPreloadKey(
        'https://cdn.ogabassey.com/core-assets/products/iphone.avif'
      )
    ).toBe('direct:https://cdn.ogabassey.com/core-assets/products/iphone.avif');
  });
});
