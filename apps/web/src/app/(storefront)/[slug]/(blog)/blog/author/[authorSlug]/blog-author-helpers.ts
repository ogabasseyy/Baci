import { BLOG_LISTING_PAGE_SIZE } from '@/lib/blog-listing-page-size';
import { buildBlogOrganizationId } from '@/lib/blog-organization-id';
import { generateBreadcrumbSchema } from '@/lib/seo-utils';

interface AuthorSchemaAuthor {
  bio?: string | null;
  name: string;
  title?: string | null;
}

interface AuthorSchemaPost {
  slug: string;
  title: string;
}

interface BuildBlogAuthorSchemasInput {
  author: AuthorSchemaAuthor;
  authorPageUrl: string;
  baseUrl: string;
  currentPage: number;
  merchantBusinessName: string;
  normalizedAuthorSlug: string;
  personImageUrl: string;
  posts: readonly AuthorSchemaPost[];
  sameAs: readonly string[];
  totalPosts: number;
}

export function labelForProfileUrl(url: string): string {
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

export function buildBlogAuthorSchemas({
  author,
  authorPageUrl,
  baseUrl,
  currentPage,
  merchantBusinessName,
  normalizedAuthorSlug,
  personImageUrl,
  posts,
  sameAs,
  totalPosts,
}: BuildBlogAuthorSchemasInput) {
  const personId = `${baseUrl}#author-${normalizedAuthorSlug}`;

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
        name: merchantBusinessName,
        url: baseUrl,
      },
    },
  };

  const breadcrumbSchema = generateBreadcrumbSchema([
    { name: merchantBusinessName, url: baseUrl },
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

  return { breadcrumbSchema, itemListSchema, profilePageSchema };
}
