import { type ComponentProps, Fragment, type ReactNode } from 'react';
import { SafeHtml } from '@/components/ui/safe-html';
import type { SanitizedHtml } from '@/components/ui/sanitized-html';
import { prepareLegacyBlogPostMarkup } from './prepare-legacy-blog-post-markup';
import { splitSanitizedBlogHtmlForInlineAds } from './split-sanitized-blog-html';

interface BlogLegacyContentProps {
  html?: string;
  sanitizedHtml?: SanitizedHtml;
  featuredImageUrl?: string | null;
  renderInArticleAdSlot?: (slotIndex: number) => ReactNode;
  trustedPriorityImageSources?: ComponentProps<
    typeof SafeHtml
  >['trustedPriorityImageSources'];
}

/**
 * Renders sanitized legacy/HTML blog content using the resolved storefront
 * theme, optionally interleaving spaced `DeferredAdUnit` slots at balanced
 * top-level `</p>` boundaries inside height-locked `AdSlotShell` containers to
 * prevent ad-activation layout shift.
 */
export function BlogLegacyContent({
  html = '',
  sanitizedHtml,
  featuredImageUrl,
  renderInArticleAdSlot,
  trustedPriorityImageSources,
}: BlogLegacyContentProps) {
  const preparedHtml =
    sanitizedHtml ??
    prepareLegacyBlogPostMarkup({
      featuredImageUrl,
      html,
      trustedPriorityImageSources,
    }).html;

  const chunks = splitSanitizedBlogHtmlForInlineAds(
    preparedHtml,
    Boolean(renderInArticleAdSlot),
    { trustedPriorityImageSources }
  );

  if (chunks.length <= 1) {
    return (
      <SafeHtml
        data-testid="blog-post-legacy-content"
        sanitizedHtml={preparedHtml}
        className="blog-content-renderer prose dark:prose-invert prose-baci max-w-none w-full"
      />
    );
  }

  return (
    <div
      data-testid="blog-post-legacy-content"
      className="blog-content-renderer prose dark:prose-invert prose-baci max-w-none w-full"
    >
      {chunks.map((chunk, idx) => {
        const adNode =
          idx < chunks.length - 1 ? renderInArticleAdSlot?.(idx) : null;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: HTML split chunks are static in server-rendered document order.
          <Fragment key={`legacy-chunk-${idx}`}>
            <SafeHtml sanitizedHtml={chunk} className="contents" />
            {adNode ? (
              <div className="not-prose -mx-6 my-8 hidden justify-center min-[340px]:flex sm:mx-0">
                {adNode}
              </div>
            ) : null}
          </Fragment>
        );
      })}
    </div>
  );
}
