import { markdownResponse } from '@/lib/llms-markdown';
import { isMarkdownMirrorRequest } from '@/lib/llms-markdown-mirror';

export type StorefrontMarkdownResponder = (
  body: string,
  canonicalUrl: string
) => Response;

/**
 * Request-bound storefront markdown responder. Explicit `.md` mirrors get
 * `noindex` plus a canonical `Link` to the HTML page; negotiated markdown on
 * the canonical URL keeps the indexable headers.
 */
export function createStorefrontMarkdownResponder(
  request: Pick<Request, 'headers'>
): StorefrontMarkdownResponder {
  const isMirror = isMarkdownMirrorRequest(request);
  return (body, canonicalUrl) =>
    markdownResponse(body, {
      noStore: true,
      mirrorCanonicalUrl: isMirror ? canonicalUrl : undefined,
    });
}
