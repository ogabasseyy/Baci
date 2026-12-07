// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import {
  isPlatformAgentHost,
  resolveStorefrontAgentMerchant,
} from './resolve-storefront-agent-merchant';

const mockGetMerchantByIdentifierOrAlias = vi.fn();

vi.mock('@/lib/get-merchant-by-identifier-or-alias', () => ({
  getMerchantByIdentifierOrAlias: (...args: unknown[]) =>
    mockGetMerchantByIdentifierOrAlias(...args),
}));

describe('resolveStorefrontAgentMerchant', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('distinguishes platform hosts from storefront hosts', () => {
    expect(isPlatformAgentHost('usebaci.com', 'usebaci.com')).toBe(true);
    expect(isPlatformAgentHost('www.usebaci.com', 'usebaci.com')).toBe(true);
    expect(isPlatformAgentHost('localhost:3000', 'usebaci.com')).toBe(true);
    expect(isPlatformAgentHost('preview.vercel.app', 'usebaci.com')).toBe(true);
    expect(
      isPlatformAgentHost(
        'preview.vercel.app',
        'usebaci.com',
        new Headers({ 'x-merchant-slug': 'ogabassey' })
      )
    ).toBe(false);
    expect(isPlatformAgentHost('ogabassey.com', 'usebaci.com')).toBe(false);
    expect(isPlatformAgentHost('acme.usebaci.com', 'usebaci.com')).toBe(false);
  });

  it('skips merchant lookup on platform hosts and marks isStorefrontHost=false', async () => {
    const result = await resolveStorefrontAgentMerchant(
      new Request('https://usebaci.com/llms.txt', {
        headers: { host: 'usebaci.com' },
      })
    );

    expect(mockGetMerchantByIdentifierOrAlias).not.toHaveBeenCalled();
    expect(result).toEqual({
      hostname: 'usebaci.com',
      isOgabasseyHost: false,
      isStorefrontHost: false,
      lookupFailed: false,
      merchant: null,
    });
  });

  it('marks lookupFailed=true on storefront hosts when the resolver throws', async () => {
    mockGetMerchantByIdentifierOrAlias.mockRejectedValueOnce(
      new Error('db timeout')
    );

    const result = await resolveStorefrontAgentMerchant(
      new Request('https://ogabassey.com/llms.txt', {
        headers: { host: 'ogabassey.com' },
      })
    );

    expect(result).toEqual({
      hostname: 'ogabassey.com',
      isOgabasseyHost: true,
      isStorefrontHost: true,
      lookupFailed: true,
      merchant: null,
    });
  });

  it('clears lookupFailed when a subsequent candidate resolves the merchant', async () => {
    const merchant = {
      id: 'm-1',
      slug: 'acme',
      business_name: 'Acme',
    } as CachedMerchant;
    mockGetMerchantByIdentifierOrAlias
      .mockRejectedValueOnce(new Error('alias miss'))
      .mockResolvedValueOnce(merchant);

    const result = await resolveStorefrontAgentMerchant(
      new Request('https://acme.example/llms.txt', {
        headers: {
          host: 'acme.example',
          'x-merchant-slug': 'acme',
        },
      })
    );

    expect(result).toEqual({
      hostname: 'acme.example',
      isOgabasseyHost: false,
      isStorefrontHost: true,
      lookupFailed: false,
      merchant,
    });
  });
});
