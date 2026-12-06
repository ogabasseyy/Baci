import type { ComponentProps } from 'react';
import type { SafeHtml } from '@/components/ui/safe-html';
import { sanitizeForSafeHtml } from '@/components/ui/sanitized-html';
import { removeDuplicateLegacyFeaturedImage } from '@/lib/blog-legacy-featured-image-dedupe';
import { prepareSanitizedBlogHtmlHeadings } from './split-sanitized-blog-html';

export function prepareLegacyBlogPostMarkup({
  featuredImageUrl,
  html,
  trustedPriorityImageSources,
}: {
  featuredImageUrl?: string | null;
  html: string;
  trustedPriorityImageSources?: ComponentProps<
    typeof SafeHtml
  >['trustedPriorityImageSources'];
}) {
  const deduped = removeDuplicateLegacyFeaturedImage(html, featuredImageUrl);
  const sanitized = sanitizeForSafeHtml(deduped, {
    normalizeHeadingHierarchy: true,
    normalizeSeoAnchors: true,
    trustedPriorityImageSources,
  });
  return prepareSanitizedBlogHtmlHeadings(sanitized, {
    trustedPriorityImageSources,
  });
}
