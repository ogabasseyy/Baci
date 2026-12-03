import { Tag } from 'lucide-react';
import { BlogContentRenderer } from '@/components/blog/renderer/BlogContentRenderer';
import { TableOfContents } from '@/components/blog/table-of-contents';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { rewriteStorefrontContentHref } from '@/lib/storefront-content-link-rewriting';
import { isDeadStorefrontContentHref } from '@/lib/storefront-content-link-targets';
import { isOgabasseyBlogStaticTenant } from '../blog-category-routing';
import { BlogContextualCommerceCallout } from './BlogContextualCommerceCallout';
import { BlogLegacyContent } from './BlogLegacyContent';
import { OgabasseyBlogPostAdLayout } from './BlogPostAdLayout';
import { OgabasseyBlogEndAd } from './BlogPostEndAd';
import {
  type BlogRelatedArticle,
  BlogRelatedArticles,
} from './BlogRelatedArticles';
import { BlogRelatedProducts } from './BlogRelatedProducts';
import { BlogVideoPanel } from './BlogVideoPanel';
import { resolveContentLinks } from './blog-content-link-resolution';
import { buildBlogUrl, resolveBlogPostContent } from './blog-post-content';
import type { BlogRelatedProduct } from './blog-related-product';
import { prepareLegacyBlogPostMarkup } from './prepare-legacy-blog-post-markup';
import { renderOgabasseyBlogInlineAdSlot } from './render-blog-inline-ad-slot';

export interface BlogPostBodyProps {
  basePath: string;
  baseUrl: string;
  currencySource?: { country?: string | null; payout_currency?: string | null };
  content: unknown;
  locale?: string;
  merchantId?: string;
  merchantSlug: string;
  postUrl?: string;
  post: {
    author_bio?: string | null;
    category?: string | null;
    id: string;
    slug: string;
    tags?: string[] | null;
    title: string;
    featured_image_url?: string | null;
  };
  video?: {
    thumbnailUrl: string;
    title: string;
    videoId: string;
    watchUrl: string;
  } | null;
  relatedProducts?: BlogRelatedProduct[];
  relatedPosts: BlogRelatedArticle[];
}

const EMPTY_RELATED_PRODUCTS: NonNullable<
  BlogPostBodyProps['relatedProducts']
> = [];

export async function BlogPostBody({
  basePath,
  baseUrl,
  currencySource,
  content,
  locale,
  merchantId,
  merchantSlug,
  post,
  postUrl,
  relatedProducts = EMPTY_RELATED_PRODUCTS,
  relatedPosts,
  video,
}: BlogPostBodyProps) {
  // The current post page template always renders an above-the-fold hero image
  // slot, falling back to /placeholder.png when a post has no stored featured
  // image. Keep body images lazy so the page never emits two high-priority image
  // candidates for the same viewport.
  const hasPreloadedHeroImage = true;
  const { deadContentLinks, rewrites } = await resolveContentLinks(
    content,
    merchantId,
    merchantSlug,
    baseUrl
  );
  const deadBlogSlugs = new Set(deadContentLinks.blog);
  const deadProductSlugs = new Set(deadContentLinks.products);
  const hasDeadContentLinks =
    deadBlogSlugs.size > 0 || deadProductSlugs.size > 0;
  const hasContentLinkRewrites =
    Object.keys(rewrites.blogSlugs).length > 0 ||
    Object.keys(rewrites.productPaths).length > 0;

  const { isJson, legacyHtml, legacyPriorityImageSources, renderedContent } =
    await resolveBlogPostContent(content, {
      catalogPrices: { products: relatedProducts, currencySource },
      basePath,
      baseUrl,
      fallbackImageAlt: post.title,
      hasPreloadedHeroImage,
      isDeadHref:
        hasDeadContentLinks || hasContentLinkRewrites
          ? (href) =>
              isDeadStorefrontContentHref(href, {
                basePath,
                deadBlogSlugs,
                deadProductSlugs,
              })
          : undefined,
      merchantSlug,
      rewriteHref: hasContentLinkRewrites
        ? (href) => rewriteStorefrontContentHref(href, { basePath, rewrites })
        : undefined,
    });
  const shareUrl = postUrl || buildBlogUrl(baseUrl, basePath, post.slug);
  const safeRelatedProducts = relatedProducts.flatMap((product) => {
    const name = typeof product.name === 'string' ? product.name.trim() : '';
    const slug = typeof product.slug === 'string' ? product.slug.trim() : '';
    const categorySlug =
      typeof product.category_slug === 'string'
        ? product.category_slug.trim()
        : '';

    if (!name || !slug) {
      return [];
    }

    return [
      {
        ...product,
        category_slug: categorySlug || null,
        name,
        slug,
      },
    ];
  });

  const showOgabasseyBlogAds = isOgabasseyBlogStaticTenant(merchantSlug);
  const preparedLegacy = !isJson
    ? prepareLegacyBlogPostMarkup({
        featuredImageUrl: post.featured_image_url,
        html: legacyHtml,
        trustedPriorityImageSources: legacyPriorityImageSources,
      })
    : null;
  const renderInlineAdSlot = showOgabasseyBlogAds
    ? (slotIndex: number) =>
        renderOgabasseyBlogInlineAdSlot(
          post.id,
          showOgabasseyBlogAds,
          slotIndex
        )
    : undefined;

  return (
    <div className="content-auto [contain-intrinsic-size:1152px_2400px]">
      <OgabasseyBlogPostAdLayout
        enabled={showOgabasseyBlogAds}
        postId={post.id}
      >
        {isJson ? (
          <TableOfContents />
        ) : preparedLegacy && preparedLegacy.headings.length >= 3 ? (
          <TableOfContents items={preparedLegacy.headings} />
        ) : null}

        <div className="mb-8">
          {isJson ? (
            <BlogContentRenderer
              json={renderedContent}
              basePath={basePath}
              baseUrl={baseUrl}
              contentLinkRewrites={
                hasContentLinkRewrites ? rewrites : undefined
              }
              deadContentLinks={
                hasDeadContentLinks ? deadContentLinks : undefined
              }
              inArticleAdSlot={renderOgabasseyBlogInlineAdSlot(
                post.id,
                showOgabasseyBlogAds
              )}
              renderInArticleAdSlot={renderInlineAdSlot}
              merchantSlug={merchantSlug}
              priorityInlineImageSrc={hasPreloadedHeroImage ? null : undefined}
            />
          ) : (
            <BlogLegacyContent
              sanitizedHtml={preparedLegacy?.html}
              renderInArticleAdSlot={renderInlineAdSlot}
            />
          )}
        </div>

        <BlogContextualCommerceCallout
          basePath={basePath}
          category={post.category}
          enabled={showOgabasseyBlogAds}
          slug={post.slug}
          title={post.title}
        />

        <OgabasseyBlogEndAd enabled={showOgabasseyBlogAds} postId={post.id} />

        {video && <BlogVideoPanel video={video} />}

        {post.tags && post.tags.length > 0 && (
          <div className="mb-8 flex flex-wrap items-center gap-2 border-t pt-8">
            <Tag className="size-4 text-muted-foreground" />
            {post.tags.map((tag) => (
              <Badge key={tag} variant="outline">
                {tag}
              </Badge>
            ))}
          </div>
        )}

        <div className="mb-12 flex items-center gap-4 border-b pb-8">
          <span className="text-sm text-muted-foreground">
            Share this article:
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" className="min-h-11" asChild>
              <a
                href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(post.title)}&url=${encodeURIComponent(shareUrl)}`}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Share on Twitter (opens in new tab)"
              >
                Twitter
              </a>
            </Button>
            <Button variant="outline" size="sm" className="min-h-11" asChild>
              <a
                href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareUrl)}`}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Share on LinkedIn (opens in new tab)"
              >
                LinkedIn
              </a>
            </Button>
            <Button variant="outline" size="sm" className="min-h-11" asChild>
              <a
                href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}`}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Share on Facebook (opens in new tab)"
              >
                Facebook
              </a>
            </Button>
          </div>
        </div>
      </OgabasseyBlogPostAdLayout>

      <BlogRelatedArticles
        basePath={basePath}
        locale={locale}
        posts={relatedPosts}
      />

      {safeRelatedProducts.length > 0 && (
        <BlogRelatedProducts
          basePath={basePath}
          currencySource={currencySource}
          products={safeRelatedProducts.slice(0, 8)}
        />
      )}
    </div>
  );
}
