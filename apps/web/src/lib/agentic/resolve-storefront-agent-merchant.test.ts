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

  it('distinguishes platform hosts (including *.vercel.app previews) from storefront hosts', () => {
    expect(isPlatformAgentHost('usebaci.com', 'usebaci.com')).toBe(true);
    expect(isPlatformAgentHost('www.usebaci.com', 'usebaci.com')).toBe(true);
    expect(isPlatformAgentHost('localhost:3000', 'usebaci.com')).toBe(true);
    expect(isPlatformAgentHost('preview.vercel.app', 'usebaci.com')).toBe(true);
    expect(isPlatformAgentHost('ogabassey.com', 'usebaci.com')).toBe(false);
    expect(isPlatformAgentHost('acme.usebaci.com', 'usebaci.com')).toBe(false);
  });

  it('skips merchant lookup on platform hosts even when spoofed tenant headers are supplied', async () => {
    const result = await resolveStorefrontAgentMerchant(
      new Request('https://usebaci.com/openapi.json', {
        headers: {
          host: 'usebaci.com',
          'x-merchant-slug': 'ogabassey',
          'x-custom-domain': 'ogabassey.com',
          'x-forwarded-host': 'ogabassey.com',
        },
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

  it('ignores spoofed x-merchant-slug, x-custom-domain, and x-forwarded-host on storefront hosts', async () => {
    const victimMerchant = {
      id: 'm-victim',
      slug: 'victim',
      business_name: 'Victim Store',
      storefront_brand_settings: { allow_agent_discovery: false },
    } as CachedMerchant;
    mockGetMerchantByIdentifierOrAlias.mockResolvedValueOnce(victimMerchant);

    const result = await resolveStorefrontAgentMerchant(
      new Request('https://victim.example/openapi.json', {
        headers: {
          host: 'victim.example',
          'x-merchant-slug': 'ogabassey',
          'x-custom-domain': 'ogabassey.com',
          'x-forwarded-host': 'ogabassey.com',
        },
      })
    );

    expect(mockGetMerchantByIdentifierOrAlias).toHaveBeenCalledTimes(1);
    expect(mockGetMerchantByIdentifierOrAlias).toHaveBeenCalledWith(
      'victim.example'
    );
    expect(result).toEqual({
      hostname: 'victim.example',
      isOgabasseyHost: false,
      isStorefrontHost: true,
      lookupFailed: false,
      merchant: victimMerchant,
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

  it('clears lookupFailed when the www fallback candidate resolves the merchant', async () => {
    const merchant = {
      id: 'm-1',
      slug: 'acme',
      business_name: 'Acme',
    } as CachedMerchant;
    mockGetMerchantByIdentifierOrAlias
      .mockRejectedValueOnce(new Error('non-www miss'))
      .mockResolvedValueOnce(merchant);

    const result = await resolveStorefrontAgentMerchant(
      new Request('https://www.acme.example/llms.txt', {
        headers: {
          host: 'www.acme.example',
        },
      })
    );

    expect(mockGetMerchantByIdentifierOrAlias).toHaveBeenNthCalledWith(
      1,
      'acme.example'
    );
    expect(mockGetMerchantByIdentifierOrAlias).toHaveBeenNthCalledWith(
      2,
      'www.acme.example'
    );
    expect(result).toEqual({
      hostname: 'acme.example',
      isOgabasseyHost: false,
      isStorefrontHost: true,
      lookupFailed: false,
      merchant,
    });
  });

  it('retains lookupFailed=true when the primary non-www candidate throws and the www fallback returns null', async () => {
    // Prevents false 404 deindexing when a live store's primary apex domain
    // lookup fails transiently while the secondary www.* alias returns null.
    mockGetMerchantByIdentifierOrAlias
      .mockRejectedValueOnce(new Error('transient primary db error'))
      .mockResolvedValueOnce(null);

    const result = await resolveStorefrontAgentMerchant(
      new Request('https://www.acme.example/llms.txt', {
        headers: { host: 'www.acme.example' },
      })
    );

    expect(result).toEqual({
      hostname: 'acme.example',
      isOgabasseyHost: false,
      isStorefrontHost: true,
      lookupFailed: true,
      merchant: null,
    });
  });

  it('treats Vercel preview hosts as strictly platform-only even when tenant headers are present', async () => {
    const result = await resolveStorefrontAgentMerchant(
      new Request('https://preview.vercel.app/llms.txt', {
        headers: {
          host: 'preview.vercel.app',
          'x-merchant-slug': 'ogabassey',
          'x-custom-domain': 'ogabassey.com',
          'x-forwarded-host': 'ogabassey.com',
        },
      })
    );

    expect(mockGetMerchantByIdentifierOrAlias).not.toHaveBeenCalled();
    expect(result).toEqual({
      hostname: 'preview.vercel.app',
      isOgabasseyHost: false,
      isStorefrontHost: false,
      lookupFailed: false,
      merchant: null,
    });
  });
});
