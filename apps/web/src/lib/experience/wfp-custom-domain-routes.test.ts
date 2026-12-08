// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  assertCustomDomainRouteTokenReady,
  reconcileWfpCustomDomainWorkerRoutes,
} from './wfp-custom-domain-routes';

const ZONE_ID = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4';

describe('reconcileWfpCustomDomainWorkerRoutes', () => {
  it('attaches and detaches dispatch routes, refuses foreign/null route overwrites, and surfaces rollback failures', async () => {
    await expect(
      reconcileWfpCustomDomainWorkerRoutes({
        saasZoneId: '',
        apiToken: 'cf-route-tok',
        attachDomains: ['orbit.example'],
      })
    ).rejects.toThrow('WFP_CUSTOM_DOMAIN_SAAS_ZONE_REQUIRED');
    await expect(
      reconcileWfpCustomDomainWorkerRoutes({
        saasZoneId: ZONE_ID,
        apiToken: '',
        attachDomains: ['orbit.example'],
      })
    ).rejects.toThrow('MISSING_CLOUDFLARE_SAAS_ROUTE_TOKEN');
    expect(() =>
      assertCustomDomainRouteTokenReady({
        saasZoneId: ZONE_ID,
        cloudflareRouteToken: 'shared-tok',
        prodToken: 'shared-tok',
        domains: ['orbit.example'],
      })
    ).toThrow('WFP_TOKEN_REUSE_FORBIDDEN');

    const routes = new Map<
      string,
      { id: string; pattern: string; script: string | null }
    >([
      [
        'r_foreign',
        { id: 'r_foreign', pattern: 'foreign.example/*', script: 'old-worker' },
      ],
      ['r_null', { id: 'r_null', pattern: 'bypass.example/*', script: null }],
      [
        'r_retire',
        {
          id: 'r_retire',
          pattern: 'retire.example/*',
          script: 'baci-storefront-dispatch',
        },
      ],
    ]);
    let seq = 1;
    let failUndo = false;
    const mockFetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const body = init?.body
          ? (JSON.parse(String(init.body)) as {
              pattern: string;
              script: string | null;
            })
          : undefined;
        if (method === 'GET' && url.endsWith('/workers/routes')) {
          return Response.json({
            success: true,
            result: Array.from(routes.values()),
          });
        }
        if (method === 'POST' && url.endsWith('/workers/routes') && body) {
          if (failUndo)
            return Response.json({ success: false }, { status: 500 });
          const id = `r_new_${seq++}`;
          routes.set(id, { id, pattern: body.pattern, script: body.script });
          return Response.json({ success: true, result: { id } });
        }
        const idMatch = /\/workers\/routes\/([^/]+)$/.exec(url);
        if (method === 'DELETE' && idMatch?.[1]) {
          if (failUndo)
            return Response.json({ success: false }, { status: 500 });
          routes.delete(idMatch[1]);
          return Response.json({ success: true, result: { id: idMatch[1] } });
        }
        return Response.json({ success: false }, { status: 404 });
      }
    );

    // Refuses to overwrite routes owned by a foreign Worker or Worker=None bypass
    await expect(
      reconcileWfpCustomDomainWorkerRoutes({
        saasZoneId: ZONE_ID,
        apiToken: 'cf-route-tok',
        fetchImpl: mockFetch as typeof fetch,
        attachDomains: ['foreign.example'],
      })
    ).rejects.toThrow('WFP_CUSTOM_DOMAIN_FOREIGN_ROUTE_CONFLICT');
    await expect(
      reconcileWfpCustomDomainWorkerRoutes({
        saasZoneId: ZONE_ID,
        apiToken: 'cf-route-tok',
        fetchImpl: mockFetch as typeof fetch,
        attachDomains: ['bypass.example'],
      })
    ).rejects.toThrow('WFP_CUSTOM_DOMAIN_FOREIGN_ROUTE_CONFLICT');
    expect(routes.get('r_foreign')?.script).toBe('old-worker');
    expect(routes.get('r_null')?.script).toBeNull();

    const synced = await reconcileWfpCustomDomainWorkerRoutes({
      saasZoneId: ZONE_ID,
      apiToken: 'cf-route-tok',
      fetchImpl: mockFetch as typeof fetch,
      attachDomains: ['orbit.example'],
      detachDomains: ['retire.example'],
    });
    expect(synced.attachedPatterns).toEqual(['orbit.example/*']);
    expect(synced.detachedPatterns).toEqual(['retire.example/*']);

    // Surfaces rollback undo failure instead of silently swallowing it
    failUndo = true;
    await expect(synced.rollbackRoutes()).rejects.toThrow(
      'WFP_CUSTOM_DOMAIN_ROUTE_ROLLBACK_FAILED'
    );

    failUndo = false;
    await synced.rollbackRoutes();
    expect(routes.has('r_new_1')).toBe(false);
  });
});
