import type { createServer } from 'node:http';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  Miniflare,
  type Request as MiniflareRequest,
  Response as MiniflareResponse,
} from 'miniflare';
import {
  type VerifiedWorkerRelease,
  verifyCompiledWorkerRelease,
} from '../../src/lib/experience/verify-worker-release';
import { handleWorkerEdgeCatalogOutbound } from '../../src/lib/experience/worker-edge-catalog-bridge';
import {
  BODYLESS_STATUSES,
  createPreviewCatalogOutboundGuard,
  createPreviewNodeHttpServer,
  MAX_WORKER_PREVIEW_BODY_BYTES,
  matchDeclaredAssetId,
  type PreviewDeclaredAsset,
  readBoundedWorkerBody,
  readCookie,
  runWithDeadline,
  safeTokenEquals,
  sanitizeWorkerHeaders,
  sanitizeWorkerResponseHeaders,
  serveStaticReleaseAsset,
} from './worker-preview-helpers';

export type { PreviewDeclaredAsset };

export interface WorkerPreviewHarnessOptions {
  merchantId: string;
  merchantSlug: string;
  ownerUserId: string;
  /** High-entropy ephemeral secret (prefer Authorization: Bearer or HttpOnly cookie; query param is stripped before Worker dispatch and never logged). */
  previewToken: string;
  release: VerifiedWorkerRelease;
  anonClient: SupabaseClient;
  declaredAssets?: ReadonlyMap<string, PreviewDeclaredAsset>;
  isBindingActive?: () => Promise<boolean>;
  dispatchTimeoutMs?: number;
  /** Short-TTL bootstrap window (default 120s) for `?preview_token=` before steady-state HttpOnly cookie / Bearer auth is required. */
  queryTokenTtlMs?: number;
  /** Server-side launches set true to require x-baci-preview-actor; loopback browser tabs authenticate via previewToken secret. */
  requireActorHeader?: boolean;
}

export async function startWorkerPreviewHarness(
  options: WorkerPreviewHarnessOptions
) {
  const release = verifyCompiledWorkerRelease(options.release);
  if (!/^[A-Za-z0-9_.-]{16,256}$/.test(options.previewToken)) {
    throw new Error('Preview token must be 16-256 safe URL/cookie characters');
  }
  const timeoutMs = options.dispatchTimeoutMs ?? 5000;
  const queryTokenExpiresAt = Date.now() + (options.queryTokenTtlMs ?? 120_000);
  let disposed = false;
  const outboundGuard = createPreviewCatalogOutboundGuard();

  const mf = new Miniflare({
    modules: [
      { type: 'ESModule', path: 'worker.mjs', contents: release.workerCode },
    ],
    compatibilityDate: '2026-07-01',
    bindings: {},
    outboundService: async (req: MiniflareRequest) => {
      const ac = outboundGuard.acquire();
      if (!ac || disposed) {
        if (ac) outboundGuard.release(ac);
        return new MiniflareResponse(
          '{"error":"Preview catalog egress budget exceeded"}',
          {
            status: 429,
            headers: {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'no-store',
            },
          }
        );
      }
      try {
        const upstream = await handleWorkerEdgeCatalogOutbound(
          new Request(req.url, {
            method: req.method,
            headers: Object.fromEntries(req.headers.entries()),
            signal: ac.signal,
          }),
          {
            merchantId: options.merchantId,
            anonClient: options.anonClient,
            signal: ac.signal,
          }
        );
        return new MiniflareResponse(
          upstream.body ? await upstream.text() : null,
          {
            status: upstream.status,
            headers: Object.fromEntries(upstream.headers.entries()),
          }
        );
      } finally {
        outboundGuard.release(ac);
      }
    },
  });
  let disposePromise: Promise<void> | null = null;
  const disposeRuntime = (): Promise<void> => {
    outboundGuard.abortAll();
    if (disposePromise) return disposePromise;
    disposed = true;
    disposePromise = Promise.race([
      mf.dispose().catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
    return disposePromise;
  };
  await runWithDeadline(
    () => mf.ready,
    timeoutMs,
    () => void disposeRuntime()
  ).catch(async (error: unknown) => {
    await disposeRuntime();
    throw error;
  });

  let activeDispatches = 0;
  const jsonNoStore = (error: string, status: number, cache = 'no-store') =>
    Response.json({ error }, { status, headers: { 'cache-control': cache } });

  const dispatchAuthorized = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const headerActor = request.headers.get('x-baci-preview-actor');
    if (
      (options.requireActorHeader && headerActor !== options.ownerUserId) ||
      (headerActor && headerActor !== options.ownerUserId)
    ) {
      return jsonNoStore('Forbidden', 403);
    }
    const rawQueryToken = url.searchParams.get('preview_token') ?? '';
    const queryToken = Date.now() <= queryTokenExpiresAt ? rawQueryToken : '';
    const cookieToken = readCookie(
      request.headers.get('cookie'),
      'baci_worker_preview'
    );
    const bearerToken = (request.headers.get('authorization') ?? '').replace(
      /^Bearer\s+/i,
      ''
    );
    const matchedQuery = safeTokenEquals(options.previewToken, queryToken);
    const authorized = bearerToken
      ? safeTokenEquals(options.previewToken, bearerToken)
      : matchedQuery || safeTokenEquals(options.previewToken, cookieToken);
    if (!authorized) return jsonNoStore('Not Found', 404);
    if (options.isBindingActive && !(await options.isBindingActive())) {
      return jsonNoStore('Preview launch expired', 403);
    }
    if (
      request.method !== 'GET' &&
      request.method !== 'HEAD' &&
      request.method !== 'OPTIONS'
    ) {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: { allow: 'GET, HEAD, OPTIONS', 'cache-control': 'no-store' },
      });
    }
    const staticAsset = serveStaticReleaseAsset(
      request.method,
      url.pathname,
      release
    );
    if (staticAsset) return staticAsset;
    const assetId = matchDeclaredAssetId(
      url.pathname,
      options.merchantSlug,
      release.buildDigest
    );
    if (assetId) {
      const asset = options.declaredAssets?.get(assetId);
      if (!asset)
        return jsonNoStore('Asset Not Found', 404, 'private, no-store');
      return new Response(
        request.method === 'HEAD' ? null : Buffer.from(asset.bytes),
        {
          status: 200,
          headers: {
            'content-type': asset.contentType,
            'x-content-type-options': 'nosniff',
            'cache-control': 'private, no-store',
          },
        }
      );
    }
    if (disposed) return jsonNoStore('Preview closed', 503);
    const workerUrl = new URL(url.href);
    workerUrl.searchParams.delete('preview_token');
    activeDispatches += 1;
    try {
      const { mfRes, bodyBytes } = await runWithDeadline(
        async () => {
          const res = await mf.dispatchFetch(workerUrl.href, {
            method: request.method,
            headers: sanitizeWorkerHeaders(request.headers),
          });
          const bodyless =
            request.method === 'HEAD' || BODYLESS_STATUSES.has(res.status);
          const bytes = bodyless
            ? null
            : await readBoundedWorkerBody(
                res as never,
                MAX_WORKER_PREVIEW_BODY_BYTES,
                () => void disposeRuntime()
              );
          return { mfRes: res, bodyBytes: bytes };
        },
        timeoutMs,
        () => void disposeRuntime()
      );
      const outHeaders = sanitizeWorkerResponseHeaders(mfRes.headers);
      if (matchedQuery) {
        const sec = url.protocol === 'https:' ? '; Secure' : '';
        outHeaders.append(
          'set-cookie',
          `baci_worker_preview=${options.previewToken}; Path=/; HttpOnly; SameSite=Lax${sec}`
        );
      }
      return new Response(bodyBytes, {
        status: mfRes.status,
        headers: outHeaders,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : '';
      if (msg === 'WORKER_PREVIEW_TIMEOUT')
        return jsonNoStore('Worker preview timed out', 504);
      if (msg === 'WORKER_PREVIEW_BODY_TOO_LARGE')
        return jsonNoStore('Worker preview response exceeded size limit', 502);
      throw error;
    } finally {
      activeDispatches -= 1;
      if (activeDispatches <= 0) outboundGuard.abortInFlight();
    }
  };

  let httpServer: ReturnType<typeof createServer> | null = null;
  let pendingListen: Promise<string> | null = null;
  let closing = false;
  const closeSrv = async (srv: ReturnType<typeof createServer>) => {
    srv.closeAllConnections();
    await new Promise<void>((r) => srv.close(() => r()));
  };
  return {
    fetch: dispatchAuthorized,
    isDisposed: () => disposed,
    listenLocal(): Promise<string> {
      if (closing)
        return Promise.reject(new Error('Preview harness is closed'));
      const existing = httpServer?.address();
      if (existing && typeof existing !== 'string')
        return Promise.resolve(`http://127.0.0.1:${existing.port}`);
      if (pendingListen) return pendingListen;
      const bindPromise = (async () => {
        const srv = createPreviewNodeHttpServer(dispatchAuthorized);
        await new Promise<void>((resolve, reject) => {
          srv.once('error', reject);
          srv.listen(0, '127.0.0.1', resolve);
        });
        const addr = srv.address();
        if (closing || !addr || typeof addr === 'string') {
          await closeSrv(srv);
          throw new Error(
            closing
              ? 'Preview harness is closed'
              : 'Failed to bind local Worker preview server'
          );
        }
        httpServer = srv;
        return `http://127.0.0.1:${addr.port}`;
      })();
      pendingListen = bindPromise;
      void bindPromise.catch(() => {
        if (pendingListen === bindPromise) pendingListen = null;
      });
      return bindPromise;
    },
    async close(): Promise<void> {
      closing = true;
      if (pendingListen) {
        await pendingListen.catch(() => undefined);
        pendingListen = null;
      }
      const srv = httpServer;
      httpServer = null;
      if (srv) await closeSrv(srv);
      await disposeRuntime();
    },
  };
}
