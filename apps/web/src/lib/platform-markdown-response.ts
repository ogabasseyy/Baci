import { markdownResponse } from '@/lib/llms-markdown';
import {
  isMarkdownMirrorRequest,
  MARKDOWN_MIRROR_REQUEST_HEADER,
} from '@/lib/llms-markdown-mirror';

function getPlatformCanonicalOrigin(): string {
  const rootDomain = (process.env.NEXT_PUBLIC_ROOT_DOMAIN || 'usebaci.com')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  return `https://${rootDomain || 'usebaci.com'}`;
}

/**
 * Builds a cache-safe markdown response for a platform marketing mirror
 * (`/index.html.md`, `/features.md`, `/onboarding.md`, `/pricing.md`).
 *
 * Explicit `.md` requests (marked by the proxy with `x-baci-markdown-mirror`)
 * receive `X-Robots-Tag: noindex, noarchive` and an HTTP `Link` canonical to
 * the platform HTML page. Negotiated `Accept: text/markdown` requests rewritten
 * from the canonical URL stay indexable. `Vary` includes the mirror marker so
 * shared caches can never serve a noindexed mirror response to a canonical URL.
 */
export function createPlatformMarkdownResponse(
  request: Request,
  canonicalPath: '/' | '/features' | '/onboarding' | '/pricing',
  buildBody: (origin: string) => string
): Response {
  const url = new URL(request.url);
  const body = buildBody(`${url.protocol}//${url.host}`);
  const isMirror = isMarkdownMirrorRequest(request);
  const canonicalUrl =
    canonicalPath === '/'
      ? `${getPlatformCanonicalOrigin()}/`
      : `${getPlatformCanonicalOrigin()}${canonicalPath}`;

  return markdownResponse(body, {
    mirrorCanonicalUrl: isMirror ? canonicalUrl : undefined,
    varyHeaders: [MARKDOWN_MIRROR_REQUEST_HEADER],
  });
}
