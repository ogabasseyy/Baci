import { createHmac } from 'node:crypto';
import { constantTimeEqual } from '@/lib/constant-time-equal';

export const BLOG_PREVIEW_TOKEN_TTL_SECONDS = 900;
const BLOG_PREVIEW_TOKEN_PREFIX = 'bpt1';
const BLOG_PREVIEW_TOKEN_RE = /^bpt1\.(\d{10,12})\.([A-Za-z0-9_-]{43})$/;

function computeBlogPreviewMac(options: {
  secret: string;
  expSec: number;
  merchantId: string;
  merchantSlug: string;
  postSlug: string;
}): string {
  const canonical = [
    'baci-blog-preview:v1',
    String(options.expSec),
    options.merchantId.trim().toLowerCase(),
    options.merchantSlug.trim().toLowerCase(),
    options.postSlug.trim(),
  ].join(':');
  return createHmac('sha256', options.secret)
    .update(canonical, 'utf8')
    .digest('base64url');
}

/**
 * Mints a short-lived HMAC blog-preview token cryptographically bound to
 * `(merchantId, merchantSlug, postSlug, expSec)` so the global
 * `BLOG_PREVIEW_SECRET` never appears in preview URLs and leaked tokens cannot
 * mint draft proofs for another merchant.
 */
export function mintMerchantBlogPreviewToken(options: {
  secret: string;
  merchantId: string;
  merchantSlug: string;
  postSlug: string;
  nowMs?: number;
}): string {
  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const expSec = nowSec + BLOG_PREVIEW_TOKEN_TTL_SECONDS;
  const mac = computeBlogPreviewMac({
    secret: options.secret,
    expSec,
    merchantId: options.merchantId,
    merchantSlug: options.merchantSlug,
    postSlug: options.postSlug,
  });
  return `${BLOG_PREVIEW_TOKEN_PREFIX}.${expSec}.${mac}`;
}

export function parseUnexpiredBlogPreviewToken(
  token: string | null | undefined,
  nowMs = Date.now()
): { expSec: number; mac: string } | null {
  if (!token) return null;
  const match = BLOG_PREVIEW_TOKEN_RE.exec(token.trim());
  if (!match?.[1] || !match[2]) return null;
  const expSec = Number(match[1]);
  const nowSec = Math.floor(nowMs / 1000);
  if (
    !Number.isFinite(expSec) ||
    nowSec > expSec ||
    expSec > nowSec + BLOG_PREVIEW_TOKEN_TTL_SECONDS + 60
  ) {
    return null;
  }
  return { expSec, mac: match[2] };
}

export function verifyMerchantBlogPreviewToken(options: {
  token: string | null | undefined;
  secret: string;
  merchantId: string;
  merchantSlug: string;
  postSlug: string;
  nowMs?: number;
}): boolean {
  const parsed = parseUnexpiredBlogPreviewToken(options.token, options.nowMs);
  if (!parsed || !options.secret) return false;
  const expectedMac = computeBlogPreviewMac({
    secret: options.secret,
    expSec: parsed.expSec,
    merchantId: options.merchantId,
    merchantSlug: options.merchantSlug,
    postSlug: options.postSlug,
  });
  return constantTimeEqual(parsed.mac, expectedMac);
}
