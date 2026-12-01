import { timingSafeEqual } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  Miniflare,
  type Request as MiniflareRequest,
  Response as MiniflareResponse,
} from 'miniflare';
import { handleWorkerEdgeCatalogOutbound } from '../../src/lib/experience/worker-edge-catalog-bridge';
import {
  type VerifiedWorkerRelease,
  verifyCompiledWorkerRelease,
} from '../../src/lib/experience/worker-release-artifacts';

export interface WorkerPreviewHarnessOptions {
  merchantId: string;
  merchantSlug: string;
  ownerUserId: string;
  previewToken: string;
  release: VerifiedWorkerRelease;
  anonClient: SupabaseClient;
  isBindingActive?: () => Promise<boolean>;
}

function safeTokenEquals(expected: string, candidate: string): boolean {
  if (!expected || !candidate) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(candidate, 'utf8');
  if (a.byteLength !== b.byteLength) return false;
  return timingSafeEqual(a, b);
}

function readCookie(cookieHeader: string | null, name: string): string {
  if (!cookieHeader) return '';
  const prefix = `${name}=`;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return trimmed.slice(prefix.length);
    }
  }
  return '';
}

export async function startWorkerPreviewHarness(
  options: WorkerPreviewHarnessOptions
) {
  const release = verifyCompiledWorkerRelease(options.release);
  if (!options.previewToken || options.previewToken.length < 16) {
    throw new Error('Preview token must be at least 16 characters');
  }

  const mf = new Miniflare({
    modules: [
      { type: 'ESModule', path: 'worker.mjs', contents: release.workerCode },
    ],
    compatibilityDate: '2026-07-01',
    bindings: {},
    outboundService: async (req: MiniflareRequest) => {
      const upstream = await handleWorkerEdgeCatalogOutbound(
        new Request(req.url, {
          method: req.method,
          headers: Object.fromEntries(req.headers.entries()),
        }),
        {
          merchantId: options.merchantId,
          anonClient: options.anonClient,
        }
      );
      return new MiniflareResponse(
        upstream.body ? await upstream.text() : null,
        {
          status: upstream.status,
          headers: Object.fromEntries(upstream.headers.entries()),
        }
      );
    },
  });
  await mf.ready;

  const dispatchAuthorized = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const headerActor = request.headers.get('x-baci-preview-actor');
    if (headerActor && headerActor !== options.ownerUserId) {
      return Response.json(
        { error: 'Forbidden' },
        { status: 403, headers: { 'cache-control': 'no-store' } }
      );
    }

    const queryToken = url.searchParams.get('preview_token') ?? '';
    const cookieToken = readCookie(
      request.headers.get('cookie'),
      'baci_worker_preview'
    );
    const bearerToken = (request.headers.get('authorization') ?? '').replace(
      /^Bearer\s+/i,
      ''
    );
    const candidateToken = queryToken || bearerToken || cookieToken;
    if (!safeTokenEquals(options.previewToken, candidateToken)) {
      return Response.json(
        { error: 'Not Found' },
        { status: 404, headers: { 'cache-control': 'no-store' } }
      );
    }

    if (options.isBindingActive && !(await options.isBindingActive())) {
      return Response.json(
        { error: 'Preview launch expired' },
        { status: 403, headers: { 'cache-control': 'no-store' } }
      );
    }

    if (url.pathname === release.assets.clientAssetPath) {
      return new Response(
        request.method === 'HEAD' ? null : release.clientCode,
        {
          status: 200,
          headers: {
            'content-type': 'text/javascript; charset=utf-8',
            'cache-control': 'private, no-store',
          },
        }
      );
    }
    if (url.pathname === release.assets.cssAssetPath) {
      return new Response(request.method === 'HEAD' ? null : release.cssCode, {
        status: 200,
        headers: {
          'content-type': 'text/css; charset=utf-8',
          'cache-control': 'private, no-store',
        },
      });
    }

    const workerUrl = new URL(url.href);
    workerUrl.searchParams.delete('preview_token');
    const mfRes = await mf.dispatchFetch(workerUrl.href, {
      method: request.method,
      headers: Object.fromEntries(request.headers.entries()),
    });
    const outHeaders = new Headers();
    for (const [k, v] of mfRes.headers.entries()) {
      outHeaders.set(k, v);
    }
    outHeaders.set('cache-control', 'private, no-store');
    if (queryToken) {
      outHeaders.append(
        'set-cookie',
        `baci_worker_preview=${options.previewToken}; Path=/; HttpOnly; SameSite=Lax`
      );
    }
    const bodyBytes =
      request.method === 'HEAD' ? null : Buffer.from(await mfRes.arrayBuffer());
    return new Response(bodyBytes, {
      status: mfRes.status,
      headers: outHeaders,
    });
  };

  let httpServer: ReturnType<typeof createServer> | null = null;

  return {
    fetch: dispatchAuthorized,
    async listenLocal(): Promise<string> {
      if (httpServer) {
        const existing = httpServer.address();
        if (existing && typeof existing !== 'string') {
          return `http://127.0.0.1:${existing.port}`;
        }
      }
      const srv = createServer(
        async (req: IncomingMessage, res: ServerResponse) => {
          try {
            const host = req.headers.host ?? '127.0.0.1';
            const fullUrl = `http://${host}${req.url ?? '/'}`;
            const headers = new Headers();
            for (const [k, v] of Object.entries(req.headers)) {
              if (typeof v === 'string') headers.set(k, v);
              else if (Array.isArray(v)) headers.set(k, v.join(', '));
            }
            const response = await dispatchAuthorized(
              new Request(fullUrl, { method: req.method ?? 'GET', headers })
            );
            res.statusCode = response.status;
            response.headers.forEach((value, key) => {
              res.setHeader(key, value);
            });
            const setCookies = response.headers.getSetCookie?.() ?? [];
            if (setCookies.length > 0) {
              res.setHeader('set-cookie', setCookies);
            }
            const buf = Buffer.from(await response.arrayBuffer());
            res.end(buf);
          } catch {
            res.statusCode = 500;
            res.end('Internal Preview Error');
          }
        }
      );
      await new Promise<void>((resolve, reject) => {
        srv.once('error', reject);
        srv.listen(0, '127.0.0.1', resolve);
      });
      httpServer = srv;
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('Failed to bind local Worker preview server');
      }
      return `http://127.0.0.1:${addr.port}`;
    },
    async close(): Promise<void> {
      if (httpServer) {
        const srv = httpServer;
        httpServer = null;
        srv.closeAllConnections();
        await new Promise<void>((resolve) => srv.close(() => resolve()));
      }
      await mf.dispose();
    },
  };
}
