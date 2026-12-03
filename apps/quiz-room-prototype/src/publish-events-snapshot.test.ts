import { describe, expect, it, vi } from 'vitest';
import {
  createDeps,
  EVENT_ID,
  MERCHANT_ID,
} from '../test/fixtures/edge-offload';
import { handleEdgeOffloadRoute } from './edge-offload-routes';
import { cacheRawSnapshot, getCachedRawSnapshot } from './events-edge-query';

describe('snapshot publication routes', () => {
  it('retains the last cached schedule if the primary write fails', async () => {
    const now = Date.now();
    const key = `events-snapshot:id:${MERCHANT_ID}`;
    const previous = { merchantId: MERCHANT_ID, updatedAtMs: now, events: [] };
    cacheRawSnapshot(key, previous, now);
    const url = new URL('https://edge.test/api/quiz/admin/events-snapshot');
    const { deps } = createDeps({
      getCoordinatorStub: () => ({
        fetch: async () => new Response(null, { status: 503 }),
      }),
    });
    const res = await handleEdgeOffloadRoute(
      new Request(url, {
        method: 'POST',
        headers: { Authorization: 'Bearer coord-secret' },
        body: JSON.stringify(previous),
      }),
      url,
      deps
    );
    expect(res?.status).toBe(503);
    expect(getCachedRawSnapshot(key, now)).toEqual(previous);
  });
  it.each([
    'id',
    'slug',
  ])('preserves only the warm %s alias on a mirror failure', async (failed) => {
    const now = Date.now();
    const previous = {
      merchantId: MERCHANT_ID,
      merchantSlug: 'store',
      updatedAtMs: now,
      events: [],
    };
    const keys = {
      id: `events-snapshot:id:${MERCHANT_ID}`,
      slug: 'events-snapshot:slug:store',
    };
    for (const key of Object.values(keys)) cacheRawSnapshot(key, previous, now);
    const { deps } = createDeps({
      eventsKv: { get: vi.fn(), put: vi.fn() },
      getCoordinatorStub: (key) => ({
        fetch: async () =>
          Response.json({
            applied: true,
            snapshot: previous,
            mirrored: key !== keys[failed as keyof typeof keys],
          }),
      }),
    });
    const url = new URL('https://edge.test/api/quiz/admin/events-snapshot');
    await expect(
      handleEdgeOffloadRoute(
        new Request(url, {
          method: 'POST',
          headers: { Authorization: 'Bearer coord-secret' },
          body: JSON.stringify(previous),
        }),
        url,
        deps
      )
    ).rejects.toMatchObject({ code: 'QUIZ_SNAPSHOT_MIRROR_FAILED' });
    for (const [alias, key] of Object.entries(keys)) {
      expect(getCachedRawSnapshot(key, now)).toEqual(
        alias === failed ? previous : undefined
      );
      expect(getCachedRawSnapshot(key, now + 2000)).toBeUndefined();
    }
  });
  it.each([
    'id',
    'slug',
  ])('returns 503 for an unreadable %s receipt', async (alias) => {
    const url = new URL('https://edge.test/api/quiz/admin/events-snapshot');
    const snapshot = {
      merchantId: MERCHANT_ID,
      merchantSlug: 'store',
      updatedAtMs: Date.now(),
      events: [],
    };
    const fetch = vi.fn();
    if (alias === 'slug')
      fetch.mockResolvedValueOnce(Response.json({ applied: true, snapshot }));
    fetch.mockResolvedValueOnce(new Response(''));
    const { deps } = createDeps({ getCoordinatorStub: () => ({ fetch }) });
    await expect(
      handleEdgeOffloadRoute(
        new Request(url, {
          method: 'POST',
          headers: { Authorization: 'Bearer coord-secret' },
          body: JSON.stringify(snapshot),
        }),
        url,
        deps
      )
    ).rejects.toMatchObject({ status: 503 });
  });
  it('refuses a legacy response with a mismatched merchant before publishing the slug', async () => {
    const url = new URL('https://edge.test/api/quiz/admin/events-snapshot');
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ applied: false }))
      .mockResolvedValueOnce(
        Response.json({
          merchantId: 'other',
          merchantSlug: 'store',
          updatedAtMs: Date.now(),
          events: [],
        })
      );
    const { deps } = createDeps({ getCoordinatorStub: () => ({ fetch }) });
    await expect(
      handleEdgeOffloadRoute(
        new Request(url, {
          method: 'POST',
          headers: { Authorization: 'Bearer coord-secret' },
          body: JSON.stringify({ merchantId: MERCHANT_ID, events: [] }),
        }),
        url,
        deps
      )
    ).rejects.toMatchObject({ status: 503 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it.each([
    'stale legacy primary',
    'conflicting slug',
    'offline slug',
  ])('reports %s as retryable', async (mode) => {
    const snapshot = {
      merchantId: MERCHANT_ID,
      merchantSlug: 'store',
      updatedAtMs: Date.now(),
      events: [],
    };
    const fetch = vi.fn();
    if (mode === 'offline slug') {
      fetch.mockResolvedValueOnce(Response.json({ applied: true, snapshot }));
      fetch.mockResolvedValueOnce(new Response(null, { status: 502 }));
    } else if (mode === 'conflicting slug') {
      fetch.mockResolvedValueOnce(Response.json({ applied: true, snapshot }));
      fetch.mockResolvedValueOnce(
        Response.json({
          applied: false,
          mirrored: true,
          snapshot: { ...snapshot, merchantId: 'another-store' },
        })
      );
    } else {
      fetch.mockResolvedValueOnce(Response.json({ applied: false }));
      fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
    }
    const { deps } = createDeps({ getCoordinatorStub: () => ({ fetch }) });
    const url = new URL('https://edge.test/api/quiz/admin/events-snapshot');
    await expect(
      handleEdgeOffloadRoute(
        new Request(url, {
          method: 'POST',
          headers: { Authorization: 'Bearer coord-secret' },
          body: JSON.stringify(snapshot),
        }),
        url,
        deps
      )
    ).rejects.toMatchObject({ status: 503 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('fans out events snapshot writes to id and slug stubs and requires coordinator auth', async () => {
    const { deps, coordFetches } = createDeps();
    const unauthReq = new Request(
      'https://edge.test/api/quiz/admin/events-snapshot',
      { method: 'POST', body: '{}' }
    );
    await expect(
      handleEdgeOffloadRoute(unauthReq, new URL(unauthReq.url), deps)
    ).rejects.toMatchObject({ status: 401 });

    const req = new Request(
      'https://edge.test/api/quiz/admin/events-snapshot',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer coord-secret' },
        body: JSON.stringify({
          merchantId: MERCHANT_ID,
          merchantSlug: 'ogabassey',
          events: [{ id: EVENT_ID, status: 'scheduled' }],
        }),
      }
    );
    const res = await handleEdgeOffloadRoute(req, new URL(req.url), deps);
    expect(res?.status).toBe(200);
    expect(coordFetches.has(`events-snapshot:id:${MERCHANT_ID}`)).toBe(true);
    expect(coordFetches.has('events-snapshot:slug:ogabassey')).toBe(true);
  });

  it('loads the canonical snapshot when a previous coordinator version returns a receipt only', async () => {
    const current = {
      merchantId: MERCHANT_ID,
      merchantSlug: 'ogabassey',
      sourceUpdatedAtMs: 2,
      updatedAtMs: Date.now(),
      events: [],
    };
    const primary = vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith('/internal/events-snapshot-raw')
        ? Response.json(current)
        : Response.json({ ok: true, applied: false })
    );
    const slug = vi.fn(async () => Response.json({ ok: true, applied: true }));
    const getCoordinatorStub = vi.fn((name: string) => ({
      fetch: (name.endsWith(MERCHANT_ID) ? primary : slug) as typeof fetch,
    }));
    const { deps } = createDeps({ getCoordinatorStub });
    const url = new URL('https://edge.test/api/quiz/admin/events-snapshot');
    const response = await handleEdgeOffloadRoute(
      new Request(url, {
        method: 'POST',
        headers: { Authorization: 'Bearer coord-secret' },
        body: JSON.stringify({
          ...current,
          merchantSlug: 'old-slug',
          sourceUpdatedAtMs: 1,
        }),
      }),
      url,
      deps
    );

    expect(await response?.json()).toMatchObject({
      applied: false,
      sourceUpdatedAtMs: 2,
    });
    expect(primary).toHaveBeenCalledTimes(2);
    expect(getCoordinatorStub.mock.calls).toEqual([
      [`events-snapshot:id:${MERCHANT_ID}`],
      [`events-snapshot:id:${MERCHANT_ID}`],
      ['events-snapshot:slug:ogabassey'],
    ]);
  });
});
