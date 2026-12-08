import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { provisionStorefrontEdgeResources } from './provision-edge-resources';
import { BACI_R2_PREVIEW_LIFECYCLE_RULES } from './r2-preview-lifecycle-rules';

const here = dirname(fileURLToPath(import.meta.url));
const ACCOUNT_ID = '17f9bcc57406cccc35f867a0545fa5ed';

describe('provisionStorefrontEdgeResources bucket, lifecycle, and zones', () => {
  it('creates missing R2 bucket, preserves unrelated lifecycle rules while installing preview & 7-day multipart rules, and provisions untrusted namespaces', async () => {
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    const unrelatedRule = {
      id: 'retain-audit-archives',
      enabled: true,
      conditions: { prefix: 'archives/' },
      deleteObjectsTransition: { condition: { type: 'Age', maxAge: 2_592_000 } },
    };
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
              errors: [
                {
                  code: 10006,
                  message: 'The specified bucket does not exist.',
                },
              ],
            },
            { status: 404 }
          );
        }
        if (method === 'POST' && url.endsWith('/r2/buckets')) {
          return Response.json({ success: true, result: { name: body.name } });
        }
        if (
          method === 'GET' &&
          url.endsWith('/r2/buckets/baci-storefront-releases/lifecycle')
        ) {
          return Response.json({
            success: true,
            result: {
              rules: [
                unrelatedRule,
                {
                  id: 'expire-preview-release-snapshots',
                  enabled: false,
                  conditions: { prefix: 'old/' },
                },
              ],
            },
          });
        }
        if (
          method === 'PUT' &&
          url.endsWith('/r2/buckets/baci-storefront-releases/lifecycle')
        ) {
          return Response.json({ success: true, result: {} });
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
      (c) =>
        c.method === 'POST' && c.url.endsWith('/workers/dispatch/namespaces')
    );
    expect(nsPostCall?.body).toEqual({
      name: 'baci-storefront-prod',
      trusted_workers: false,
    });
    const lifecyclePutCall = calls.find(
      (c) =>
        c.method === 'PUT' &&
        c.url.endsWith('/r2/buckets/baci-storefront-releases/lifecycle')
    );
    expect(lifecyclePutCall?.body).toEqual({
      rules: [
        unrelatedRule,
        {
          id: 'Default Multipart Abort Rule',
          enabled: true,
          conditions: { prefix: '' },
          abortMultipartUploadsTransition: {
            condition: { type: 'Age', maxAge: 604_800 },
          },
        },
        ...BACI_R2_PREVIEW_LIFECYCLE_RULES,
      ],
    });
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
      if (
        url.endsWith('/r2/buckets/baci-storefront-releases') ||
        url.endsWith('/r2/buckets/baci-storefront-releases/lifecycle')
      ) {
        return Response.json({ success: true, result: { rules: [] } });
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
