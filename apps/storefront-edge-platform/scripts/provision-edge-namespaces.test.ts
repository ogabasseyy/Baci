import { describe, expect, it, vi } from 'vitest';
import { provisionStorefrontEdgeResources } from './provision-edge-resources';

const ACCOUNT_ID = '17f9bcc57406cccc35f867a0545fa5ed';

describe('provisionStorefrontEdgeResources WfP dispatch namespace isolation', () => {
  it('surfaces actionable WFP_SUBSCRIPTION_REQUIRED error on Cloudflare code 10121', async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (
        url.endsWith('/r2/buckets/baci-storefront-releases') ||
        url.endsWith('/r2/buckets/baci-storefront-releases/lifecycle')
      ) {
        return Response.json({
          success: true,
          result: { name: 'baci-storefront-releases', rules: [] },
        });
      }
      return Response.json(
        {
          success: false,
          errors: [
            { code: 10121, message: 'No access to dispatch namespaces' },
          ],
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
        if (
          url.endsWith('/r2/buckets/baci-storefront-releases') ||
          url.endsWith('/r2/buckets/baci-storefront-releases/lifecycle')
        ) {
          return Response.json({
            success: true,
            result: { name: 'baci-storefront-releases', rules: [] },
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
          {
            success: false,
            errors: [{ code: 10026, message: 'already exists' }],
          },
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
      if (
        url.endsWith('/r2/buckets/baci-storefront-releases') ||
        url.endsWith('/r2/buckets/baci-storefront-releases/lifecycle')
      ) {
        return Response.json({
          success: true,
          result: { name: 'baci-storefront-releases', rules: [] },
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
      if (
        url.endsWith('/r2/buckets/baci-storefront-releases') ||
        url.endsWith('/r2/buckets/baci-storefront-releases/lifecycle')
      ) {
        return Response.json({ success: true, result: { rules: [] } });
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
});
