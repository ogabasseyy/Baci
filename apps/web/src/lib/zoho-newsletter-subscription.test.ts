import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseConfig } from './zoho-blog-campaign-dispatch.test-utils';
import {
  syncZohoNewsletterSubscriber,
  syncZohoNewsletterUnsubscribe,
} from './zoho-newsletter-subscription';

const merchantZohoSettings = {
  zohoCampaigns: {
    enabled: true,
    fromEmail: 'news@merchant.test',
    listKey: 'merchant-list-key',
  },
};

function createSupabaseMock(customSettings: unknown = merchantZohoSettings) {
  return {
    // The refresh token is stored apart from custom_settings (read via RPC).
    rpc: () => ({ data: 'merchant-refresh-token', error: null }),
    from(table: string) {
      const maybeSingle = () =>
        table === 'merchant_feature_settings'
          ? { data: { custom_settings: customSettings }, error: null }
          : {
              data: {
                brand_colors: { primary: '#dc2626' },
                business_name: 'Oga Gadgets',
              },
              error: null,
            };
      return { select: () => ({ eq: () => ({ maybeSingle }) }) };
    },
  } as unknown as SupabaseClient;
}

describe('syncZohoNewsletterSubscriber', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('subscribes the email to the merchant Zoho list', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'access-token' }), {
          status: 200,
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: '200', status: 'success' }), {
          status: 200,
        })
      );

    const result = await syncZohoNewsletterSubscriber({
      config: baseConfig,
      email: 'Customer@Example.com',
      fetchImpl,
      merchantId: 'merchant-1',
      source: 'footer',
      supabase: createSupabaseMock(),
    });

    expect(result.status).toBe('synced');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1]?.[0]).toBe(
      'https://campaigns.zoho.com/api/v1.1/listsubscribe'
    );

    const body = fetchImpl.mock.calls[1]?.[1]?.body as URLSearchParams;
    expect(body.get('listkey')).toBe('merchant-list-key');
    expect(body.get('contactinfo')).toBe(
      JSON.stringify({
        ContactEmail: 'customer@example.com',
        Source: 'footer',
      })
    );
  });

  it('skips when Zoho Campaigns is not configured for the merchant', async () => {
    const fetchImpl = vi.fn();

    const result = await syncZohoNewsletterSubscriber({
      config: baseConfig,
      email: 'customer@example.com',
      fetchImpl,
      merchantId: 'merchant-1',
      source: 'widget',
      supabase: createSupabaseMock({ zohoCampaigns: { enabled: false } }),
    });

    expect(result).toEqual({
      reason: 'Zoho Campaigns is not enabled for this merchant',
      status: 'skipped',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('enforces config.requestTimeoutMs, retries once, and reports timeout on persistent hang', async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        })
    ) as unknown as typeof fetch;

    const pending = syncZohoNewsletterSubscriber({
      config: { ...baseConfig, requestTimeoutMs: 5 },
      email: 'customer@example.com',
      fetchImpl,
      merchantId: 'merchant-1',
      retryDelayMs: 10,
      source: 'footer',
      supabase: createSupabaseMock(),
    });
    await vi.runAllTimersAsync();
    const result = await pending;

    expect(result).toEqual({
      error: 'Zoho Campaigns request timed out after 5ms',
      status: 'failed',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith(
      'Zoho newsletter subscriber sync failed',
      {
        error: 'Zoho Campaigns request timed out after 5ms',
        merchantId: 'merchant-1',
      }
    );
  });

  it('retries transient 5xx/network failures during listsubscribe without re-refreshing token', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'access-token' }), {
          status: 200,
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'upstream error' }), {
          status: 503,
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: '200', status: 'success' }), {
          status: 200,
        })
      );

    const result = await syncZohoNewsletterSubscriber({
      config: baseConfig,
      email: 'customer@example.com',
      fetchImpl,
      merchantId: 'merchant-1',
      retryDelayMs: 0,
      source: 'footer',
      supabase: createSupabaseMock(),
    });

    expect(result).toEqual({ status: 'synced' });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl.mock.calls[0]?.[0]).toContain('/oauth/v2/token');
    expect(fetchImpl.mock.calls[1]?.[0]).toContain('/listsubscribe');
    expect(fetchImpl.mock.calls[2]?.[0]).toContain('/listsubscribe');
    expect(console.error).not.toHaveBeenCalled();
  });

  it('unwraps undici error.cause and code into the logged and returned error message', async () => {
    const cause = Object.assign(new Error('Connect Timeout Error'), {
      name: 'ConnectTimeoutError',
      code: 'UND_ERR_CONNECT_TIMEOUT',
    });
    const fetchImpl = vi
      .fn()
      .mockRejectedValue(new TypeError('fetch failed', { cause }));

    const result = await syncZohoNewsletterSubscriber({
      config: baseConfig,
      email: 'customer@example.com',
      fetchImpl,
      merchantId: 'merchant-1',
      retryDelayMs: 0,
      source: 'footer',
      supabase: createSupabaseMock(),
    });

    expect(result).toEqual({
      error:
        'fetch failed: ConnectTimeoutError [UND_ERR_CONNECT_TIMEOUT]: Connect Timeout Error',
      status: 'failed',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith(
      'Zoho newsletter subscriber sync failed',
      {
        error:
          'fetch failed: ConnectTimeoutError [UND_ERR_CONNECT_TIMEOUT]: Connect Timeout Error',
        merchantId: 'merchant-1',
      }
    );
  });

  it('does not retry non-transient 400 Zoho errors', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'invalid_grant' }), {
        status: 400,
      })
    );

    const result = await syncZohoNewsletterSubscriber({
      config: baseConfig,
      email: 'customer@example.com',
      fetchImpl,
      merchantId: 'merchant-1',
      retryDelayMs: 0,
      source: 'footer',
      supabase: createSupabaseMock(),
    });

    expect(result).toEqual({
      error: 'Zoho OAuth token refresh failed: invalid_grant',
      status: 'failed',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it('retries and succeeds when headers arrive before timeout but body reading stalls past requestTimeoutMs', async () => {
    vi.useFakeTimers();
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'access-token' }), {
          status: 200,
        })
      )
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: () => new Promise<string>(() => {}),
      } as unknown as Response)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: '200', status: 'success' }), {
          status: 200,
        })
      );

    const pending = syncZohoNewsletterSubscriber({
      config: { ...baseConfig, requestTimeoutMs: 50 },
      email: 'customer@example.com',
      fetchImpl,
      merchantId: 'merchant-1',
      retryDelayMs: 0,
      source: 'footer',
      supabase: createSupabaseMock(),
    });

    await vi.advanceTimersByTimeAsync(50);
    const result = await pending;

    expect(result).toEqual({ status: 'synced' });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('unsubscribes the email from the merchant Zoho list', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'access-token' }), {
          status: 200,
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: '200', status: 'success' }), {
          status: 200,
        })
      );

    const result = await syncZohoNewsletterUnsubscribe({
      config: baseConfig,
      email: 'Leave@Example.com',
      fetchImpl,
      merchantId: 'merchant-1',
      retryDelayMs: 0,
      supabase: createSupabaseMock(),
    });

    expect(result.status).toBe('synced');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1]?.[0]).toBe(
      'https://campaigns.zoho.com/api/v1.1/listunsubscribe'
    );
    const body = fetchImpl.mock.calls[1]?.[1]?.body as URLSearchParams;
    expect(body.get('listkey')).toBe('merchant-list-key');
    expect(body.get('contactinfo')).toBe(
      JSON.stringify({ ContactEmail: 'leave@example.com' })
    );
  });
});
