/**
 * Indexing contract for storefront markdown representations.
 *
 * Markdown is served two ways:
 * - Negotiated: `Accept: text/markdown` on the canonical HTML URL. That URL IS
 *   the indexed page, so the markdown response must never carry `noindex`.
 * - Explicit mirror: a separate `.md` URL (e.g. `/phones/iphone-15.md`). These
 *   are publicly linked from llms.txt and markdown bodies, so they must stay
 *   out of search indexes and point back to their HTML page via an HTTP
 *   `Link: <…>; rel="canonical"` header (markdown has no `<head>`).
 *
 * The proxy is the only layer that sees the original pathname, so it marks
 * explicit-mirror rewrites with {@link MARKDOWN_MIRROR_REQUEST_HEADER} and
 * always strips a client-supplied value.
 */
export const MARKDOWN_MIRROR_REQUEST_HEADER = 'x-baci-markdown-mirror';

const MARKDOWN_MIRROR_REQUEST_VALUE = 'explicit';

/** True when the original request path is an explicit `.md` mirror URL. */
export function isExplicitMarkdownMirrorPath(pathname: string): boolean {
  return pathname.toLowerCase().endsWith('.md');
}

/** Sets or clears the proxy-owned mirror marker on forwarded request headers. */
export function setMarkdownMirrorRequestHeader(
  headers: Headers,
  originalPathname: string
): void {
  if (isExplicitMarkdownMirrorPath(originalPathname)) {
    headers.set(MARKDOWN_MIRROR_REQUEST_HEADER, MARKDOWN_MIRROR_REQUEST_VALUE);
  } else {
    headers.delete(MARKDOWN_MIRROR_REQUEST_HEADER);
  }
}

/** True when the proxy marked this request as an explicit `.md` mirror. */
export function isMarkdownMirrorRequest(request: Pick<Request, 'headers'>) {
  return (
    request.headers.get(MARKDOWN_MIRROR_REQUEST_HEADER) ===
    MARKDOWN_MIRROR_REQUEST_VALUE
  );
}

/**
 * Builds the `Link` canonical header value, or null when the URL is not an
 * absolute http(s) URL. `URL#href` percent-encodes `<`, `>`, and whitespace,
 * so the value cannot break out of the angle-bracket target.
 */
export function buildCanonicalLinkHeader(canonicalUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(canonicalUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }
  return `<${parsed.href}>; rel="canonical"`;
}
