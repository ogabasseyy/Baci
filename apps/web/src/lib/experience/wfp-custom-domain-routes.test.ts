// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { reconcileWfpCustomDomainWorkerRoutes } from './wfp-custom-domain-routes';

const ZONE_ID = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4';

describe('reconcileWfpCustomDomainWorkerRoutes', () => {
  it('attaches, updates, detaches, and rolls back per-hostname Cloudflare Worker routes without zone-wide catch-alls', async () => {
    await expect(
      reconcileWfpCustomDomainWorkerRoutes({
        saasZoneId: '',
        apiToken: 'cf-route-tok',
        attachDomains: ['orbit.example'],
      })
    ).rejects.toThrow('WFP_CUSTOM_DOMAIN_SAAS_ZONE_REQUIRED');

    const routes = new Map<
      string,
      { id: string; pattern: string; script: string | null }
    >([
      [
        'r_legacy',
        { id: 'r_legacy', pattern: 'legacy.example/*', script: 'old-worker' },
      ],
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
          const id = `r_new_${seq++}`;
          routes.set(id, { id, pattern: body.pattern, script: body.script });
          return Response.json({ success: true, result: { id } });
        }
        const idMatch = /\/workers\/routes\/([^/]+)$/.exec(url);
        if (method === 'PUT' && idMatch?.[1] && body) {
          routes.set(idMatch[1], {
            id: idMatch[1],
            pattern: body.pattern,
            script: body.script,
          });
          return Response.json({ success: true, result: { id: idMatch[1] } });
        }
        if (method === 'DELETE' && idMatch?.[1]) {
          routes.delete(idMatch[1]);
          return Response.json({ success: true, result: { id: idMatch[1] } });
        }
        return Response.json({ success: false }, { status: 404 });
      }
    );

    const synced = await reconcileWfpCustomDomainWorkerRoutes({
      saasZoneId: ZONE_ID,
      apiToken: 'cf-route-tok',
      fetchImpl: mockFetch as typeof fetch,
      attachDomains: ['orbit.example', 'legacy.example'],
      detachDomains: ['retire.example'],
    });
    expect(synced.attachedPatterns).toEqual([
      'orbit.example/*',
      'legacy.example/*',
    ]);
    expect(synced.detachedPatterns).toEqual(['retire.example/*']);
    expect(
      Array.from(routes.values()).map((r) => [r.pattern, r.script])
    ).toEqual([
      ['legacy.example/*', 'baci-storefront-dispatch'],
      ['orbit.example/*', 'baci-storefront-dispatch'],
    ]);

    await synced.rollbackRoutes();
    expect(
      Array.from(routes.values())
        .map((r) => [r.pattern, r.script])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    ).toEqual([
      ['legacy.example/*', 'old-worker'],
      ['retire.example/*', 'baci-storefront-dispatch'],
    ]);
  });
});
