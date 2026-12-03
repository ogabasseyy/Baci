import { ArrowLeft } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { notFound, permanentRedirect, redirect } from 'next/navigation';
import { resolveBlogCatchAllOutcome } from '@/app/(storefront)/[slug]/(blog)/blog/[...catchAll]/blog-catch-all-resolution';
import { JsonLd } from '@/components/seo/json-ld';
import { DeferredAdUnit } from '@/components/storefront/ogabassey/components/deferred-ad-unit';
import { getBlogAuthorBySlug } from '@/lib/blog-authors';
import { BLOG_LISTING_PAGE_SIZE } from '@/lib/blog-listing-page-size';
import { buildBlogOrganizationId } from '@/lib/blog-organization-id';
import { getCachedBlogAuthor } from '@/lib/cached-data';
import { asRoute } from '@/lib/routes';
import { sanitizeSchemaUrl } from '@/lib/sanitize-json-ld';
import { generateBreadcrumbSchema } from '@/lib/seo-utils';
import { buildStoreUrl } from '@/lib/store-url';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { isOgabasseyBlogStaticTenant } from '../../blog-category-routing';
import { parseBlogListingPage } from '../../blog-listing-page-params';
import {
  type BlogSearchParamValue,
  toSingleBlogSearchParam,
} from '../../blog-search-params';
import { BlogAuthorPagination } from './blog-author-pagination';

interface BlogAuthorPageContentProps {
  params: Promise<{ slug: string; authorSlug: string }>;
  searchParams?: Promise<{ page?: BlogSearchParamValue }>;
}

function labelForProfileUrl(url: string): string {
  if (url.includes('instagram.com')) return 'Instagram';
  if (url.includes('linkedin.com')) return 'LinkedIn';
  if (url.includes('x.com') || url.includes('twitter.com')) return 'X';
  if (url.includes('youtube.com')) return 'YouTube';
  if (url.includes('tiktok.com')) return 'TikTok';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'Profile';
  }
}

export async function BlogAuthorPageContent({
  params,
  searchParams,
}: BlogAuthorPageContentProps) {
  const { slug, authorSlug } = await params;
  const requestedPage = parseBlogListingPage(
    toSingleBlogSearchParam((await searchParams)?.page)
  );
  const normalizedAuthorSlug = authorSlug.toLowerCase();

  const profile = getBlogAuthorBySlug(normalizedAuthorSlug, slug);
  if (!profile) {
    const fallbackOutcome = await resolveBlogCatchAllOutcome({
      params: Promise.resolve({
        slug,
        catchAll: ['author', normalizedAuthorSlug],
      }),
    });

    if (fallbackOutcome.type === 'redirect') {
      if (fallbackOutcome.status === 308) {
        permanentRedirect(asRoute(fallbackOutcome.url));
      }
      redirect(asRoute(fallbackOutcome.url));
    }

    notFound();
  }

  const data = await getCachedBlogAuthor(slug, profile.name, {
    page: requestedPage,
  });
  if (!data) {
    notFound();
  }

  const { merchant, author, posts, totalPosts, totalPages, currentPage } = data;
  if (isStorefrontUnpublished(merchant)) {
    return null;
  }
  const isOgabassey = isOgabasseyBlogStaticTenant(merchant.slug);
  const baseUrl = buildStoreUrl(merchant);
  // Keep interactive navigation relative to the current storefront origin.
  // This avoids request-header dynamic APIs while preserving custom-domain,
  // merchant-subdomain, preview, and /slug-prefixed browsing contexts.
  const blogRouteHref = '..';
  const authorRouteHref = `./${normalizedAuthorSlug}`;
  const authorPageUrl = `${baseUrl}/blog/author/${normalizedAuthorSlug}`;

  const buildAuthorPageHref = (page: number): string =>
    page > 1 ? `${authorRouteHref}?page=${page}` : authorRouteHref;
  const buildAuthorPageUrl = (page: number): string =>
    page > 1 ? `${authorPageUrl}?page=${page}` : authorPageUrl;

  // Stale paginated URL (e.g. /blog/author/x?page=999) -> last valid page.
  if (currentPage > totalPages) {
    redirect(asRoute(buildAuthorPageHref(totalPages)));
  }

  const personId = `${baseUrl}#author-${normalizedAuthorSlug}`;
  const personImageUrl = author.imageUrl
    ? sanitizeSchemaUrl(author.imageUrl)
    : '';
  const { sameAs } = profile;

  const previousPageUrl =
    currentPage > 1 ? buildAuthorPageUrl(currentPage - 1) : undefined;
  const nextPageUrl =
    currentPage < totalPages ? buildAuthorPageUrl(currentPage + 1) : undefined;
  const paginationHeadLinks = (
    <>
      {currentPage > 1 ? (
        <meta name="robots" content="noindex, follow" />
      ) : null}
      {previousPageUrl ? <link href={previousPageUrl} rel="prev" /> : null}
      {nextPageUrl ? <link href={nextPageUrl} rel="next" /> : null}
    </>
  );

  const profilePageSchema = {
    '@context': 'https://schema.org',
    '@type': 'ProfilePage',
    '@id': authorPageUrl,
    url: authorPageUrl,
    mainEntity: {
      '@type': 'Person',
      '@id': personId,
      name: author.name,
      url: authorPageUrl,
      ...(author.title ? { jobTitle: author.title } : {}),
      ...(author.bio ? { description: author.bio } : {}),
      ...(personImageUrl ? { image: personImageUrl } : {}),
      ...(sameAs.length > 0 ? { sameAs } : {}),
      worksFor: {
        '@type': 'Organization',
        '@id': buildBlogOrganizationId(baseUrl),
        name: merchant.business_name,
        url: baseUrl,
      },
    },
  };

  const breadcrumbSchema = generateBreadcrumbSchema([
    { name: merchant.business_name, url: baseUrl },
    { name: 'Blog', url: `${baseUrl}/blog` },
    { name: author.name, url: authorPageUrl },
  ]);

  const itemListStartPosition = (currentPage - 1) * BLOG_LISTING_PAGE_SIZE;
  const itemListSchema =
    posts.length > 0
      ? {
          '@context': 'https://schema.org',
          '@type': 'ItemList',
          name: `Articles by ${author.name}`,
          numberOfItems: totalPosts,
          itemListElement: posts.map((post, index) => ({
            '@type': 'ListItem',
            position: itemListStartPosition + index + 1,
            url: `${baseUrl}/blog/${post.slug}`,
            name: post.title,
          })),
        }
      : null;

  return (
    <>
      {paginationHeadLinks}
      <JsonLd data={profilePageSchema} />
      <JsonLd data={breadcrumbSchema} />
      {itemListSchema && <JsonLd data={itemListSchema} />}

      <div
        className={
          isOgabassey
            ? 'min-h-screen bg-[light-dark(#faf8f5,#141414)] text-store-background-text'
            : 'min-h-screen bg-background'
        }
      >
        <div className="border-border border-b">
          <div className="mx-auto max-w-5xl px-4 py-3 md:px-6">
            <Link
              href={asRoute(blogRouteHref)}
              className="inline-flex min-h-11 items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-store-primary"
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
              Back to Blog
            </Link>
          </div>
        </div>

        <main className="mx-auto max-w-5xl px-4 py-8 md:px-6 md:py-12">
          <header className="mb-10 flex flex-col items-center gap-5 rounded-3xl border border-border bg-card p-6 text-center text-card-foreground md:flex-row md:flex-wrap md:items-start md:gap-x-6 md:text-left">
            {author.imageUrl && (
              <Image
                src={author.imageUrl}
                alt=""
                width={120}
                height={120}
                className="size-24 shrink-0 rounded-full object-cover"
                sizes="96px"
              />
            )}
            <div className="min-w-0 md:flex-1">
              <h1 className="text-4xl font-bold tracking-tight md:text-5xl">
                {author.name}
              </h1>
              {author.title && (
                <p className="mt-1 text-muted-foreground">
                  {author.title} at {merchant.business_name}
                </p>
              )}
            </div>
            {author.bio && (
              <p className="max-w-2xl leading-relaxed text-muted-foreground md:basis-full">
                {author.bio}
              </p>
            )}
            {sameAs.length > 0 && (
              <ul className="flex flex-wrap items-center justify-center gap-2 md:justify-start">
                {sameAs.map((url) => (
                  <li key={url}>
                    <a
                      href={url}
                      target="_blank"
                      rel="me noopener noreferrer"
                      className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-store-primary"
                    >
                      {labelForProfileUrl(url)}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </header>

          {isOgabassey ? (
            <div className="-mx-4 mb-10 hidden justify-center min-[300px]:flex sm:mx-0">
              <DeferredAdUnit
                activateOnInteraction
                activateOnScroll
                deferInteractionActivationUntilNextPaint
                placementKey="BLOG_SIDEBAR"
                slotInstance={`blog-author-${normalizedAuthorSlug}`}
                slotTargeting={{ slot_position: 'blog_author' }}
                timeoutMs={0}
              />
            </div>
          ) : null}

          <h2 className="mb-4 text-2xl font-semibold tracking-tight">
            Latest articles by {author.name}
          </h2>
          <ul className="grid gap-4 sm:grid-cols-2">
            {posts.map((post) => (
              <li key={post.id}>
                <Link
                  href={asRoute(`../${post.slug}`)}
                  className="block h-full rounded-2xl border border-border bg-card p-4 text-card-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-store-primary"
                >
                  {post.featured_image_url && (
                    <div className="mb-3 aspect-video overflow-hidden rounded-lg bg-muted">
                      <Image
                        src={post.featured_image_url}
                        alt={post.featured_image_alt || post.title}
                        width={400}
                        height={225}
                        className="size-full object-cover"
                        sizes="(max-width: 640px) 100vw, 400px"
                      />
                    </div>
                  )}
                  <h3 className="font-semibold leading-snug">{post.title}</h3>
                  {post.excerpt && (
                    <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                      {post.excerpt}
                    </p>
                  )}
                  <time
                    dateTime={post.published_at}
                    className="mt-2 block text-xs text-muted-foreground"
                  >
                    {new Date(post.published_at).toLocaleDateString('en-NG', {
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                      timeZone: 'UTC',
                    })}
                  </time>
                </Link>
              </li>
            ))}
          </ul>

          <BlogAuthorPagination
            authorName={author.name}
            buildHref={buildAuthorPageHref}
            currentPage={currentPage}
            totalPages={totalPages}
          />
        </main>
      </div>
    </>
  );
}
