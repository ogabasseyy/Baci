import { timingSafeEqual } from 'node:crypto';

export interface PreviewDeclaredAsset {
  bytes: Uint8Array;
  contentType: string;
}

const SAFE_WORKER_HEADERS = [
  'accept',
  'accept-encoding',
  'accept-language',
  'content-type',
  'if-modified-since',
  'if-none-match',
  'origin',
  'referer',
  'sec-fetch-dest',
  'sec-fetch-mode',
  'sec-fetch-site',
  'user-agent',
] as const;

const SAFE_WORKER_RESPONSE_HEADERS = [
  'content-language',
  'content-security-policy',
  'content-type',
  'referrer-policy',
  'vary',
  'x-content-type-options',
  'x-robots-tag',
] as const;

export const BODYLESS_STATUSES: ReadonlySet<number> = new Set([
  101, 204, 205, 304,
]);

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
  if (!out.has('x-content-type-options')) {
    out.set('x-content-type-options', 'nosniff');
  }
  return out;
}

export function matchDeclaredAssetId(
  pathname: string,
  merchantSlug: string,
  buildDigest: string
): string | null {
  if (pathname.startsWith('/assets/')) {
    const id = pathname.slice('/assets/'.length);
    return /^[a-z0-9][a-z0-9._-]{0,79}$/i.test(id) ? id : null;
  }
  const pubPrefix = `/published/${merchantSlug}/${buildDigest}/assets/`;
  if (pathname.startsWith(pubPrefix)) {
    const id = pathname.slice(pubPrefix.length);
    return /^[a-z0-9][a-z0-9._-]{0,79}$/i.test(id) ? id : null;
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
