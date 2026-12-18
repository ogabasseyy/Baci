import type { Route } from 'next';
import Link from 'next/link';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import {
  BLOG_HERO_IMAGE_QUALITY,
  BLOG_POST_RELATED_CARD_IMAGE_HEIGHT,
  BLOG_POST_RELATED_CARD_IMAGE_SIZES,
  BLOG_POST_RELATED_CARD_IMAGE_WIDTH,
  BLOG_POST_RELATED_CARD_MAX_SRCSET_WIDTH,
  BLOG_POST_RELATED_CARD_MIN_SRCSET_WIDTH,
} from '@/components/storefront/ogabassey/config/blog-media';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';

export interface BlogRelatedArticle {
  category?: string | null;
  featured_image_url?: string | null;
  id: string;
  published_at?: string | null;
  reading_time_minutes?: number | null;
  slug: string;
  title: string;
}

interface BlogRelatedArticlesProps {
  basePath: string;
  locale?: string;
  posts: BlogRelatedArticle[];
}

/**
 * Renders related article cards with bounded 384–750w AVIF picture sources
 * and explicit 16:9 dimensions so below-the-fold cards avoid CLS and
 * oversized JPEG downloads.
 */
export function BlogRelatedArticles({
  basePath,
  locale,
  posts,
}: BlogRelatedArticlesProps) {
  if (posts.length === 0) {
    return null;
  }

  const resolvedLocale = locale?.trim() || undefined;

  return (
    <section>
      <h2 className="mb-6 text-2xl font-bold">Related Articles</h2>
      <div className="grid gap-6 md:grid-cols-3">
        {posts.map((related) => (
          <Link
            key={related.id}
            href={`${basePath}/blog/${related.slug}` as Route}
            prefetch={false}
          >
            <Card className="group h-full transition-shadow hover:shadow-lg">
              {related.featured_image_url && (
                <div className="relative aspect-video overflow-hidden rounded-t-lg">
                  <CdnFormatImage
                    src={related.featured_image_url}
                    alt={related.title}
                    width={BLOG_POST_RELATED_CARD_IMAGE_WIDTH}
                    height={BLOG_POST_RELATED_CARD_IMAGE_HEIGHT}
                    sizes={BLOG_POST_RELATED_CARD_IMAGE_SIZES}
                    minSrcSetWidth={BLOG_POST_RELATED_CARD_MIN_SRCSET_WIDTH}
                    maxSrcSetWidth={BLOG_POST_RELATED_CARD_MAX_SRCSET_WIDTH}
                    loading="lazy"
                    fetchPriority="low"
                    quality={BLOG_HERO_IMAGE_QUALITY}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                </div>
              )}
              <CardHeader>
                {related.category && (
                  <Badge variant="secondary" className="mb-2 w-fit">
                    {related.category}
                  </Badge>
                )}
                <h3 className="line-clamp-2 text-lg font-semibold leading-none tracking-tight transition-colors group-hover:text-primary">
                  {related.title}
                </h3>
              </CardHeader>
              <CardContent>
                <div className="flex items-center gap-4 text-xs text-muted-foreground">
                  {related.published_at && (
                    <span>
                      {new Date(related.published_at).toLocaleDateString(
                        resolvedLocale
                      )}
                    </span>
                  )}
                  {related.reading_time_minutes && (
                    <span>{related.reading_time_minutes} min read</span>
                  )}
                </div>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </section>
  );
}
