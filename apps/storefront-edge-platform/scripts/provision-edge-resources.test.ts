import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { provisionStorefrontEdgeResources } from './provision-edge-resources';

const here = dirname(fileURLToPath(import.meta.url));

const ACCOUNT_ID = '17f9bcc57406cccc35f867a0545fa5ed';

describe('provisionStorefrontEdgeResources', () => {
  it('creates missing R2 bucket and untrusted WfP dispatch namespaces idempotently', async () => {
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    const mockFetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ method, url, body });

        if (
          method === 'GET' &&
          url.endsWith('/r2/buckets/baci-storefront-releases')
        ) {
          return Response.json(
            {
              success: false,
              errors: [{ code: 10006, message: 'The specified bucket does not exist.' }],
            },
            { status: 404 }
          );
        }
        if (method === 'POST' && url.endsWith('/r2/buckets')) {
          return Response.json({ success: true, result: { name: body.name } });
        }
        if (method === 'GET' && url.endsWith('/workers/dispatch/namespaces')) {
          return Response.json({
            success: true,
            result: [{ namespace_name: 'baci-storefront-preview' }],
          });
        }
        if (
          method === 'GET' &&
          url.includes('/workers/dispatch/namespaces/baci-storefront-preview')
        ) {
          return Response.json({
            success: true,
            result: { trusted_workers: false },
          });
        }
        if (method === 'POST' && url.endsWith('/workers/dispatch/namespaces')) {
          return Response.json({
            success: true,
            result: { namespace_name: body.name },
          });
        }
        if (method === 'GET' && url.includes('/zones?')) {
          const z = new URL(url).searchParams.get('name') ?? '';
          return Response.json({
            success: true,
            result: [{ id: `zone_${z}`, name: z, status: 'active' }],
          });
        }
        if (
          method === 'GET' &&
          url.endsWith('/custom_hostnames/fallback_origin')
        ) {
          return Response.json({
            success: true,
            result: { origin: 'customers.usebaci.com', status: 'active' },
          });
        }
        return Response.json({ success: false }, { status: 404 });
      }
    );

    const result = await provisionStorefrontEdgeResources({
      accountId: ACCOUNT_ID,
      apiToken: 'cf-test-token',
      fetchImpl: mockFetch as typeof fetch,
    });

    expect(result).toEqual({
      accountId: ACCOUNT_ID,
      r2Bucket: 'created',
      namespaces: {
        'baci-storefront-preview': 'exists',
        'baci-storefront-prod': 'created',
      },
      verifiedZones: ['mybaci.store', 'baci-preview.com', 'usebaci.com'],
      saasFallbackOrigin: 'customers.usebaci.com',
    });
    const nsPostCall = calls.find(
      (c) => c.method === 'POST' && c.url.endsWith('/workers/dispatch/namespaces')
    );
    expect(nsPostCall?.body).toEqual({
      name: 'baci-storefront-prod',
      trusted_workers: false,
    });
  });

  it('surfaces actionable WFP_SUBSCRIPTION_REQUIRED error on Cloudflare code 10121', async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/r2/buckets/baci-storefront-releases')) {
        return Response.json({
          success: true,
          result: { name: 'baci-storefront-releases' },
        });
      }
      return Response.json(
        {
          success: false,
          errors: [{ code: 10121, message: 'No access to dispatch namespaces' }],
        },
        { status: 403 }
      );
    });

    await expect(
      provisionStorefrontEdgeResources({
        accountId: ACCOUNT_ID,
        apiToken: 'cf-test-token',
        fetchImpl: mockFetch as typeof fetch,
      })
    ).rejects.toThrow(/WFP_SUBSCRIPTION_REQUIRED/);

    // Also maps code 10121 if returned during the initial R2 bucket check
    const bucket10121Fetch = vi.fn(async () =>
      Response.json(
        {
          success: false,
          errors: [{ code: 10121, message: 'Subscription required' }],
        },
        { status: 403 }
      )
    );
    await expect(
      provisionStorefrontEdgeResources({
        accountId: ACCOUNT_ID,
        apiToken: 'cf-test-token',
        fetchImpl: bucket10121Fetch as typeof fetch,
      })
    ).rejects.toThrow(/WFP_SUBSCRIPTION_REQUIRED/);
  });

  it('treats HTTP 409 namespace creation conflict as idempotent exists', async () => {
    const mockFetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/r2/buckets/baci-storefront-releases')) {
          return Response.json({
            success: true,
            result: { name: 'baci-storefront-releases' },
          });
        }
        if (method === 'GET' && url.endsWith('/workers/dispatch/namespaces')) {
          return Response.json({ success: true, result: [] });
        }
        if (
          method === 'GET' &&
          url.includes('/workers/dispatch/namespaces/baci-storefront-')
        ) {
          return Response.json({
            success: true,
            result: { trusted_workers: false },
          });
        }
        if (method === 'GET' && url.includes('/zones?')) {
          const z = new URL(url).searchParams.get('name') ?? '';
          return Response.json({
            success: true,
            result: [{ id: `zone_${z}`, name: z, status: 'active' }],
          });
        }
        if (
          method === 'GET' &&
          url.endsWith('/custom_hostnames/fallback_origin')
        ) {
          return Response.json({
            success: true,
            result: { origin: 'customers.usebaci.com', status: 'active' },
          });
        }
        return Response.json(
          { success: false, errors: [{ code: 10026, message: 'already exists' }] },
          { status: 409 }
        );
      }
    );

    const res = await provisionStorefrontEdgeResources({
      accountId: ACCOUNT_ID,
      apiToken: 'cf-test-token',
      fetchImpl: mockFetch as typeof fetch,
    });
    expect(res.namespaces).toEqual({
      'baci-storefront-preview': 'exists',
      'baci-storefront-prod': 'exists',
    });
  });

  it('rejects pre-existing dispatch namespaces configured with trusted_workers=true', async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/r2/buckets/baci-storefront-releases')) {
        return Response.json({
          success: true,
          result: { name: 'baci-storefront-releases' },
        });
      }
      return Response.json({
        success: true,
        result: [
          {
            namespace_name: 'baci-storefront-preview',
            trusted_workers: true,
          },
        ],
      });
    });

    await expect(
      provisionStorefrontEdgeResources({
        accountId: ACCOUNT_ID,
        apiToken: 'cf-test-token',
        fetchImpl: mockFetch as typeof fetch,
      })
    ).rejects.toThrow(/WFP_TRUSTED_NAMESPACE_FORBIDDEN/);

    // Also performs per-namespace GET and fails closed when the list response omits trusted_workers
    const omittedListFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/r2/buckets/baci-storefront-releases')) {
        return Response.json({ success: true, result: {} });
      }
      if (url.endsWith('/workers/dispatch/namespaces')) {
        return Response.json({
          success: true,
          result: [{ namespace_name: 'baci-storefront-preview' }],
        });
      }
      if (
        url.includes('/workers/dispatch/namespaces/baci-storefront-preview')
      ) {
        return Response.json({
          success: true,
          result: { trusted_workers: true },
        });
      }
      return Response.json({ success: false }, { status: 404 });
    });
    await expect(
      provisionStorefrontEdgeResources({
        accountId: ACCOUNT_ID,
        apiToken: 'cf-test-token',
        fetchImpl: omittedListFetch as typeof fetch,
      })
    ).rejects.toThrow(/WFP_TRUSTED_NAMESPACE_FORBIDDEN/);
  });

  it('scopes wrangler.dispatch.jsonc routes strictly to *.mybaci.store/* and *.baci-preview.com/* without zone-wide */* catch-alls', () => {
    const raw = readFileSync(
      join(here, '../wrangler.dispatch.jsonc'),
      'utf8'
    ).replace(/^\s*\/\/.*$/gm, '');
    const parsed = JSON.parse(raw) as {
      workers_dev?: boolean;
      routes?: Array<{ pattern: string; zone_name: string }>;
    };
    expect(parsed.workers_dev).toBe(false);
    expect(parsed.routes).toEqual([
      { pattern: '*.mybaci.store/*', zone_name: 'mybaci.store' },
      { pattern: '*.baci-preview.com/*', zone_name: 'baci-preview.com' },
    ]);
  });

  it('rejects inactive or misconfigured Cloudflare for SaaS fallback origin on usebaci.com', async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/r2/buckets/baci-storefront-releases')) {
        return Response.json({ success: true, result: {} });
      }
      if (url.endsWith('/workers/dispatch/namespaces')) {
        return Response.json({
          success: true,
          result: [
            {
              namespace_name: 'baci-storefront-preview',
              trusted_workers: false,
            },
            {
              namespace_name: 'baci-storefront-prod',
              trusted_workers: false,
            },
          ],
        });
      }
      if (url.includes('/zones?')) {
        const z = new URL(url).searchParams.get('name') ?? '';
        return Response.json({
          success: true,
          result: [{ id: `z_${z}`, name: z, status: 'active' }],
        });
      }
      if (url.endsWith('/custom_hostnames/fallback_origin')) {
        return Response.json({
          success: true,
          result: { origin: 'wrong.example.com', status: 'pending' },
        });
      }
      return Response.json({ success: false }, { status: 404 });
    });

    await expect(
      provisionStorefrontEdgeResources({
        accountId: ACCOUNT_ID,
        apiToken: 'cf-test-token',
        fetchImpl: mockFetch as typeof fetch,
      })
    ).rejects.toThrow(/SAAS_FALLBACK_ORIGIN_REQUIRED/);
  });
});
