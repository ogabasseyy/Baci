import { EDGE_PREVIEW_DOMAIN } from '@/lib/proxy/edge-cart-origin';
import { extractSubdomain, RESERVED_SUBDOMAINS } from '@/lib/proxy/host';
import { extractPreviewMerchantUuid } from './extract-preview-merchant-uuid';

export function previewOriginMerchantUuid(request: Request): string | null {
  const rawOrigin = request.headers.get('origin')?.trim();
  if (!rawOrigin || rawOrigin.toLowerCase() === 'null') {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.port !== '') {
    return null;
  }
  const hostname = parsed.hostname.replace(/\.+$/, '').toLowerCase();
  const lower = EDGE_PREVIEW_DOMAIN.toLowerCase();
  if (hostname !== lower && !hostname.endsWith(`.${lower}`)) {
    return null;
  }
  const previewSub = extractSubdomain(hostname, EDGE_PREVIEW_DOMAIN);
  if (!previewSub || RESERVED_SUBDOMAINS.has(previewSub)) {
    return null;
  }
  return extractPreviewMerchantUuid(previewSub);
}
