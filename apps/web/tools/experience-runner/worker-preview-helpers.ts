import { timingSafeEqual } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';

export interface PreviewDeclaredAsset {
  bytes: Uint8Array;
  contentType: string;
}

const SAFE_WORKER_HEADERS =
  'accept|accept-encoding|accept-language|content-type|if-modified-since|if-none-match|origin|referer|sec-fetch-dest|sec-fetch-mode|sec-fetch-site|user-agent'.split(
    '|'
  );
const SAFE_WORKER_RESPONSE_HEADERS =
  'content-language|content-security-policy|content-type|referrer-policy|vary|x-content-type-options|x-robots-tag'.split(
    '|'
  );

export const BODYLESS_STATUSES: ReadonlySet<number> = new Set([
  101, 204, 205, 304,
]);

// Reserves 256 KiB headroom below MAX_PREVIEW_DOCUMENT_BYTES (3.75 MiB) and 512 KiB below PreviewVault (4 MiB).
export const MAX_WORKER_PREVIEW_BODY_BYTES = 3_670_016;

export async function readBoundedWorkerBody(
  res: {
    headers: { get(name: string): string | null };
    body: ReadableStream<Uint8Array> | null;
  },
  maxBytes: number,
  onOverflow: () => void
): Promise<Uint8Array<ArrayBuffer>> {
  const declaredLen = Number(res.headers.get('content-length'));
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    onOverflow();
    throw new Error('WORKER_PREVIEW_BODY_TOO_LARGE');
  }
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      const buf = Buffer.from(
        next.value.buffer,
        next.value.byteOffset,
        next.value.byteLength
      );
      total += buf.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        onOverflow();
        throw new Error('WORKER_PREVIEW_BODY_TOO_LARGE');
      }
      chunks.push(buf);
    }
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    throw err;
  }
  return new Uint8Array(Buffer.concat(chunks, total));
}

export function safeTokenEquals(expected: string, candidate: string): boolean {
  if (!expected || !candidate) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(candidate, 'utf8');
  return a.byteLength === b.byteLength && timingSafeEqual(a, b);
}

export function readCookie(cookieHeader: string | null, name: string): string {
  if (!cookieHeader) return '';
  const prefix = `${name}=`;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) return trimmed.slice(prefix.length);
  }
  return '';
}

export function redactPreviewRequestUrl(raw: string): string {
  try {
    const parsed = new URL(raw, 'http://127.0.0.1');
    if (parsed.searchParams.has('preview_token')) {
      parsed.searchParams.set('preview_token', '[REDACTED]');
    }
    return raw.startsWith('http://') || raw.startsWith('https://')
      ? parsed.href
      : `${parsed.pathname}${parsed.search}`;
  } catch {
    return '[REDACTED_PREVIEW_URL]';
  }
}

function sanitizeReferer(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    parsed.searchParams.delete('preview_token');
    return parsed.href;
  } catch {
    return null;
  }
}

export function sanitizeWorkerHeaders(
  incoming: Headers
): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const name of SAFE_WORKER_HEADERS) {
    const val = incoming.get(name);
    if (val === null) continue;
    if (name === 'referer') {
      const cleaned = sanitizeReferer(val);
      if (cleaned) safe.referer = cleaned;
      continue;
    }
    safe[name] = val;
  }
  return safe;
}

export function sanitizeWorkerResponseHeaders(workerHeaders: {
  get(name: string): string | null;
}): Headers {
  const out = new Headers();
  for (const name of SAFE_WORKER_RESPONSE_HEADERS) {
    const val = workerHeaders.get(name);
    if (val !== null) out.set(name, val);
  }
  out.set('cache-control', 'private, no-store');
  if (!out.has('referrer-policy')) out.set('referrer-policy', 'no-referrer');
  if (!out.has('x-content-type-options')) {
    out.set('x-content-type-options', 'nosniff');
  }
  return out;
}

const DECLARED_ASSET_ID_RE = /^[a-z0-9-]{1,80}$/;

export function matchDeclaredAssetId(
  pathname: string,
  merchantSlug: string,
  buildDigest: string
): string | null {
  if (pathname.startsWith('/assets/')) {
    const id = pathname.slice('/assets/'.length);
    return DECLARED_ASSET_ID_RE.test(id) ? id : null;
  }
  const pubPrefix = `/published/${merchantSlug}/${buildDigest}/assets/`;
  if (pathname.startsWith(pubPrefix)) {
    const id = pathname.slice(pubPrefix.length);
    return DECLARED_ASSET_ID_RE.test(id) ? id : null;
  }
  return null;
}

export async function runWithDeadline<T>(
  work: () => Promise<T>,
  timeoutMs: number,
  onTimeout: () => void
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          onTimeout();
          reject(new Error('WORKER_PREVIEW_TIMEOUT'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function serveStaticReleaseAsset(
  method: string,
  pathname: string,
  release: {
    clientCode: string;
    cssCode: string;
    assets: { clientAssetPath: string; cssAssetPath: string };
  }
): Response | null {
  if (pathname === release.assets.clientAssetPath) {
    return new Response(method === 'HEAD' ? null : release.clientCode, {
      status: 200,
      headers: {
        'content-type': 'text/javascript; charset=utf-8',
        'cache-control': 'private, no-store',
      },
    });
  }
  if (pathname === release.assets.cssAssetPath) {
    return new Response(method === 'HEAD' ? null : release.cssCode, {
      status: 200,
      headers: {
        'content-type': 'text/css; charset=utf-8',
        'cache-control': 'private, no-store',
      },
    });
  }
  return null;
}

export function createPreviewCatalogOutboundGuard(
  limits = {
    maxConcurrency: 4,
    maxPerWindow: 16,
    windowMs: 5000,
    now: Date.now,
  }
) {
  let windowStart = limits.now();
  let windowCount = 0;
  let inFlight = 0;
  let closed = false;
  const controllers = new Set<AbortController>();
  const abortActive = () => {
    for (const ac of controllers) ac.abort();
    controllers.clear();
  };
  return {
    acquire(): AbortController | null {
      if (closed || inFlight >= limits.maxConcurrency) return null;
      const now = limits.now();
      if (now - windowStart >= limits.windowMs) {
        windowStart = now;
        windowCount = 0;
      }
      if (windowCount >= limits.maxPerWindow) return null;
      windowCount += 1;
      inFlight += 1;
      const ac = new AbortController();
      controllers.add(ac);
      return ac;
    },
    release(ac: AbortController) {
      inFlight = Math.max(0, inFlight - 1);
      controllers.delete(ac);
    },
    abortInFlight: abortActive,
    abortAll() {
      closed = true;
      abortActive();
    },
  };
}

export function createPreviewNodeHttpServer(
  dispatchAuthorized: (req: Request) => Promise<Response>
) {
  return createServer(async (req: IncomingMessage, res: ServerResponse) => {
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
      if (setCookies.length > 0) res.setHeader('set-cookie', setCookies);
      res.end(
        response.body ? Buffer.from(await response.arrayBuffer()) : undefined
      );
    } catch {
      res.statusCode = 500;
      res.end('Internal Preview Error');
    }
  });
}
