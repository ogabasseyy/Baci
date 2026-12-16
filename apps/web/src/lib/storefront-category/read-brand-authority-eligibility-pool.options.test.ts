import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPublicClient } from '@/lib/supabase/public';
import { readBrandAuthorityEligibilityPool } from './read-brand-authority-eligibility-pool';

const merchantId = 'merchant-1';

function stubGateway(
  resolve: (url: URL, init?: RequestInit) => Response | unknown
) {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://catalog.example');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'test-key');
  const gateway = vi.fn(
    async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      const outcome = await resolve(url, init);
      return outcome instanceof Response ? outcome : Response.json(outcome);
    }
  );
  vi.stubGlobal('fetch', gateway);
  return gateway;
}

describe('readBrandAuthorityEligibilityPool options', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('returns undefined without calling PostgREST categories fallback when fallbackOnMissingRpc is false', async () => {
    const gateway = stubGateway((url) => {
      if (
        url.pathname.endsWith('/rpc/get_storefront_brand_authority_pool_v1')
      ) {
        return Response.json(
          { code: 'PGRST202', message: 'missing function' },
          { status: 404 }
        );
      }
      throw new Error(`Unexpected fallback call: ${url.pathname}`);
    });
    const client = createPublicClient({ clientInfo: 'test-brand-authority' });

    await expect(
      readBrandAuthorityEligibilityPool(
        client,
        merchantId,
        'smartphones',
        ['Google'],
        300,
        { fallbackOnMissingRpc: false }
      )
    ).resolves.toBeUndefined();
    expect(gateway).toHaveBeenCalledTimes(1);

    const manyBrands = Array.from({ length: 26 }, (_, i) => `Brand${i + 1}`);
    await expect(
      readBrandAuthorityEligibilityPool(
        client,
        merchantId,
        'smartphones',
        manyBrands,
        300,
        { fallbackOnMissingRpc: false }
      )
    ).resolves.toBeUndefined();
    expect(gateway).toHaveBeenCalledTimes(1);
  });

  it('propagates caller abort signals via options.signal before and during network I/O', async () => {
    const controller = new AbortController();
    let seenSignal: AbortSignal | null | undefined;
    const gateway = stubGateway((_url, init) => {
      seenSignal = init?.signal;
      controller.abort(new Error('Aborted mid-flight'));
      return {
        categoryAvailable: true,
        truncated: false,
        products: [],
      };
    });
    const client = createPublicClient({ clientInfo: 'test-brand-authority' });

    await expect(
      readBrandAuthorityEligibilityPool(
        client,
        merchantId,
        'smartphones',
        ['Google'],
        300,
        {
          fallbackOnMissingRpc: false,
          signal: AbortSignal.abort(new Error('Pool read aborted')),
        }
      )
    ).rejects.toMatchObject({
      message: expect.stringContaining('Pool read aborted'),
    });
    expect(gateway).not.toHaveBeenCalled();

    await expect(
      readBrandAuthorityEligibilityPool(
        client,
        merchantId,
        'smartphones',
        ['Google'],
        300,
        {
          fallbackOnMissingRpc: false,
          signal: controller.signal,
        }
      )
    ).rejects.toMatchObject({
      message: expect.stringContaining('Aborted mid-flight'),
    });
    expect(seenSignal).toBeDefined();
    expect(seenSignal?.aborted).toBe(true);
  });
});
