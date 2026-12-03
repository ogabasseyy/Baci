import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invalidateSpy = vi.hoisted(() => vi.fn());

vi.mock('@/lib/domain-cache-simple', async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    '@/lib/domain-cache-simple'
  );
  return {
    ...actual,
    invalidateReverseDomainCacheForDomain: (domain: string) => {
      invalidateSpy(domain);
      return (
        actual.invalidateReverseDomainCacheForDomain as (d: string) => void
      )(domain);
    },
  };
});

import { reverseDomainCache } from '@/lib/reverse-domain-cache';
import { recordVerifiedCartCorsCustomDomain } from './record-verified-cart-cors-custom-domain';
import { warmCartCorsCustomDomains } from './warm-cart-cors-custom-domains';

describe('recordVerifiedCartCorsCustomDomain', () => {
  beforeEach(() => {
    invalidateSpy.mockClear();
    warmCartCorsCustomDomains.clear();
    reverseDomainCache.clear();
  });

  afterEach(() => {
    warmCartCorsCustomDomains.clear();
    reverseDomainCache.clear();
  });

  it('normalizes www/trailing-dot/casing and ignores blank domain or slug inputs', () => {
    recordVerifiedCartCorsCustomDomain('   ', 'ogabassey');
    recordVerifiedCartCorsCustomDomain('ogabassey.com', '   ');
    expect(invalidateSpy).not.toHaveBeenCalled();
    expect(warmCartCorsCustomDomains.get('ogabassey.com').hit).toBe(false);

    recordVerifiedCartCorsCustomDomain('  WWW.OgaBassey.COM.  ', ' OgaBassey ');
    expect(invalidateSpy).toHaveBeenCalledWith('ogabassey.com');
    expect(invalidateSpy).toHaveBeenCalledWith('www.ogabassey.com');
    expect(warmCartCorsCustomDomains.get('ogabassey.com')).toEqual({
      hit: true,
      value: 'ogabassey',
    });
  });

  it('evicts stale reverse negatives for both bare apex and www before warming', () => {
    reverseDomainCache.set('ogabassey.com', {
      slug: null,
      timestamp: Date.now(),
    });
    reverseDomainCache.set('www.ogabassey.com', {
      slug: null,
      timestamp: Date.now(),
    });

    recordVerifiedCartCorsCustomDomain('ogabassey.com', 'ogabassey');

    expect(reverseDomainCache.has('ogabassey.com')).toBe(false);
    expect(reverseDomainCache.has('www.ogabassey.com')).toBe(false);
    expect(warmCartCorsCustomDomains.get('ogabassey.com')).toEqual({
      hit: true,
      value: 'ogabassey',
    });
  });

  it('preserves matching warm reverse entries without redundant invalidation but evicts mismatched slugs', () => {
    recordVerifiedCartCorsCustomDomain('ogabassey.com', 'ogabassey');
    invalidateSpy.mockClear();

    const now = Date.now();
    reverseDomainCache.set('ogabassey.com', {
      slug: 'ogabassey',
      timestamp: now,
    });
    reverseDomainCache.set('www.ogabassey.com', {
      slug: 'ogabassey',
      timestamp: now,
    });

    recordVerifiedCartCorsCustomDomain('ogabassey.com', 'ogabassey');
    expect(invalidateSpy).not.toHaveBeenCalled();
    expect(reverseDomainCache.get('ogabassey.com')?.slug).toBe('ogabassey');

    reverseDomainCache.set('www.ogabassey.com', {
      slug: 'retired-tenant',
      timestamp: now,
    });
    recordVerifiedCartCorsCustomDomain('ogabassey.com', 'ogabassey');
    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    expect(invalidateSpy).toHaveBeenCalledWith('www.ogabassey.com');
    expect(reverseDomainCache.has('www.ogabassey.com')).toBe(false);
    expect(reverseDomainCache.get('ogabassey.com')?.slug).toBe('ogabassey');
  });
});
