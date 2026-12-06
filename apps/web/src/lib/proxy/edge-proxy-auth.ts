import { timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { isValidIP, normalizedClientIp } from '@/lib/cloudflare-peer';

const CLOUDFLARE_WORKER_SUBREQUEST_IP = '2a06:98c0:3600::103';

export function hasVerifiedEdgeProxyToken(request: NextRequest): boolean {
  const secret = process.env.STOREFRONT_EDGE_PROXY_SECRET?.trim() ?? '';
  if (secret.length < 32) return false;
  const provided = request.headers.get('x-baci-edge-proxy-token') ?? '';
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(secret, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Cross-zone Cloudflare Worker subrequests (`mybaci.store` -> `usebaci.com`)
 * overwrite `CF-Connecting-IP` with Cloudflare's fixed Worker client address
 * (`2a06:98c0:3600::103`). Only when `baci-storefront-dispatch` proves
 * authenticity via `x-baci-edge-proxy-token` do we honor the ingress visitor IP
 * it captured and forwarded in `x-baci-edge-visitor-ip`.
 */
export function getVerifiedEdgeVisitorIp(request: NextRequest): string | null {
  if (!hasVerifiedEdgeProxyToken(request)) return null;
  const raw = request.headers.get('x-baci-edge-visitor-ip')?.trim() ?? '';
  if (!raw || !isValidIP(raw)) return null;
  const normalized = normalizedClientIp(raw);
  return normalized === CLOUDFLARE_WORKER_SUBREQUEST_IP ? null : normalized;
}
