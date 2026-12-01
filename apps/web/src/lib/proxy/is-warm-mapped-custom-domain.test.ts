import { afterEach, describe, expect, it } from 'vitest';
import { warmCartCorsCustomDomains } from '@/lib/cart/warm-cart-cors-custom-domains';
import { reverseDomainCache } from '@/lib/reverse-domain-cache';
import { isWarmMappedCustomDomain } from './is-warm-mapped-custom-domain';

describe('isWarmMappedCustomDomain', () => {
  afterEach(() => {
    warmCartCorsCustomDomains.clear();
    reverseDomainCache.clear();
  });

  it('recognizes warm Edge/CORS or reverseDomainCache positive entries including www aliases and rejects unmapped domains', () => {
    expect(isWarmMappedCustomDomain('unknown-domain.example')).toBe(false);

    warmCartCorsCustomDomains.setPositive('ogabassey.com', 'ogabassey');
    expect(isWarmMappedCustomDomain('ogabassey.com')).toBe(true);
    expect(isWarmMappedCustomDomain('www.ogabassey.com')).toBe(true);

    reverseDomainCache.set('gadgetshop.ng', {
      slug: 'gadgetshop',
      timestamp: Date.now(),
    });
    expect(isWarmMappedCustomDomain('www.gadgetshop.ng')).toBe(true);

    reverseDomainCache.set('ogabassey.com', {
      slug: null,
      timestamp: Date.now(),
    });
    expect(isWarmMappedCustomDomain('ogabassey.com')).toBe(false);
    expect(isWarmMappedCustomDomain('www.ogabassey.com')).toBe(false);
  });
});
