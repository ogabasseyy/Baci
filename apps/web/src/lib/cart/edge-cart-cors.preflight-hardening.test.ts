import { afterEach, describe, expect, it, vi } from 'vitest';
import { isWarmMappedCustomDomain } from '@/lib/proxy/is-warm-mapped-custom-domain';
import { reverseDomainCache } from '@/lib/reverse-domain-cache';
import {
  type CartCorsPreflightDeps,
  handleCartCorsPreflight,
} from './edge-cart-cors';
import { warmCartCorsCustomDomains } from './warm-cart-cors-custom-domains';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';

function createDeps(overrides?: Partial<CartCorsPreflightDeps>) {
  const resolveAlias = vi.fn(async (slug: string) =>
    slug === 'legacy-oga' ? 'ogabassey' : null
  );
  const rpc = vi.fn(
    async (_rpcName: string, args: { p_identifier: string }) => {
      if (
        args.p_identifier === 'ogabassey' ||
        args.p_identifier === 'ogabassey.com'
      ) {
        return {
          data: [
            {
              business_name: 'Ogabassey',
              custom_domain: 'ogabassey.com',
              id: MERCHANT_ID,
              is_published: true,
              slug: 'ogabassey',
            },
          ],
          error: null,
        };
      }
      return { data: [], error: null };
    }
  );
  return {
    deps: {
      environment: 'production',
      loadMerchantFeatures: vi.fn(async () => ({
        premium_features: ['edge_anonymous_cart'],
      })),
      resolveAlias,
      rpcClient: { rpc },
      ...overrides,
    } satisfies CartCorsPreflightDeps,
    resolveAlias,
    rpc,
  };
}

describe('handleCartCorsPreflight hardening', () => {
  afterEach(() => {
    warmCartCorsCustomDomains.clear();
    reverseDomainCache.clear();
  });

  it('evicts stale reverseDomainCache negatives when a newly activated custom domain passes preflight', async () => {
    reverseDomainCache.set('ogabassey.com', {
      slug: null,
      timestamp: Date.now(),
    });
    reverseDomainCache.set('www.ogabassey.com', {
      slug: null,
      timestamp: Date.now(),
    });
    expect(isWarmMappedCustomDomain('www.ogabassey.com')).toBe(false);

    const { deps } = createDeps();
    const response = await handleCartCorsPreflight(
      new Request('https://api.usebaci.com/api/storefront/cart/bootstrap', {
        headers: {
          'access-control-request-headers': 'content-type',
          'access-control-request-method': 'POST',
          host: 'api.usebaci.com',
          origin: 'https://www.ogabassey.com',
        },
        method: 'OPTIONS',
      }),
      ['POST'],
      deps
    );

    expect(response.status).toBe(204);
    expect(reverseDomainCache.has('ogabassey.com')).toBe(false);
    expect(reverseDomainCache.has('www.ogabassey.com')).toBe(false);
    expect(isWarmMappedCustomDomain('www.ogabassey.com')).toBe(true);
    expect(isWarmMappedCustomDomain('ogabassey.com')).toBe(true);
  });

  it('validates and bounds preflight merchantSlug hints before RPC/alias lookups and invokes alias lookup only for slug-shaped values', async () => {
    const { deps, resolveAlias, rpc } = createDeps();

    for (const invalidHint of [
      'a'.repeat(64),
      'invalid_underscore_slug',
      'bad..domain',
    ]) {
      const rejected = await handleCartCorsPreflight(
        new Request(
          `https://api.usebaci.com/api/storefront/cart?merchantSlug=${encodeURIComponent(invalidHint)}`,
          {
            headers: {
              'access-control-request-method': 'GET',
              host: 'api.usebaci.com',
              origin: 'https://ogabassey.mybaci.store',
            },
            method: 'OPTIONS',
          }
        ),
        ['GET'],
        deps
      );
      expect(rejected.status).toBe(403);
    }
    expect(rpc).not.toHaveBeenCalled();
    expect(resolveAlias).not.toHaveBeenCalled();

    for (const nonSlugHint of [
      '22222222-2222-4222-8222-222222222222',
      'other-domain.com',
    ]) {
      const nonMatching = await handleCartCorsPreflight(
        new Request(
          `https://api.usebaci.com/api/storefront/cart?merchantSlug=${encodeURIComponent(nonSlugHint)}`,
          {
            headers: {
              'access-control-request-method': 'GET',
              host: 'api.usebaci.com',
              origin: 'https://ogabassey.mybaci.store',
            },
            method: 'OPTIONS',
          }
        ),
        ['GET'],
        deps
      );
      expect(nonMatching.status).toBe(403);
    }
    expect(resolveAlias).not.toHaveBeenCalled();

    const validRetiredAlias = await handleCartCorsPreflight(
      new Request(
        'https://api.usebaci.com/api/storefront/cart?merchantSlug=legacy-oga',
        {
          headers: {
            'access-control-request-method': 'GET',
            host: 'api.usebaci.com',
            origin: 'https://ogabassey.mybaci.store',
          },
          method: 'OPTIONS',
        }
      ),
      ['GET'],
      deps
    );
    expect(validRetiredAlias.status).toBe(204);
    expect(resolveAlias).toHaveBeenCalledWith('legacy-oga');
  });
});
