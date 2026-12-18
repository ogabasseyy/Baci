import { getBlogAuthorSameAs, hasBlogAuthorPage } from '@/lib/blog-authors';
import {
  extractBlogFaqItems,
  generateFaqPageSchema,
} from '@/lib/blog-faq-schema';
import { buildBlogOrganizationId } from '@/lib/blog-organization-id';
import { buildBlogOrganizationSchema } from '@/lib/blog-organization-schema';
import { buildBlogPublisherSameAs } from '@/lib/blog-publisher-same-as';
import {
  getBlogStructuredDataImages,
  getBlogStructuredDataImageUrls,
} from '@/lib/blog-structured-data-images';
import { buildBlogVideoMetadata } from '@/lib/blog-video-metadata';
import type { JsonLdGraphData, JsonLdGraphNode } from '@/lib/json-ld-types';
import type { resolveBlogCatalogPrices } from '@/lib/resolve-blog-catalog-prices';
import { resolveBlogPostKeywords } from '@/lib/resolve-blog-post-keywords';
import { resolveBlogReadingTimeMinutes } from '@/lib/resolve-blog-reading-time';
import {
  generateBlogPostSchema,
  generateBreadcrumbSchema,
} from '@/lib/seo-utils';
import { resolveBlogCatalogPlainText } from './blog-catalog-plain-text';
import { getBlogPostTextPreview } from './blog-post-content';

type BlogPostStructuredDataInput = {
  catalogPrices?: Parameters<typeof resolveBlogCatalogPrices>[1];
  author: {
    type?: 'Person' | 'Organization';
    id?: string;
    image?: string;
    name: string;
    url: string;
  };
  baseUrl: string;
  blogIndexUrl: string;
  content: string;
  merchant: {
    business_name: string;
    country?: string | null;
    logo_url?: string | null;
    slug: string;
    social_media?: Record<string, unknown> | null;
  };
  post: {
    author_bio?: string | null;
    author_image_url?: string | null;
    author_name?: string | null;
    author_title?: string | null;
    category?: string | null;
    content?: unknown;
    excerpt?: string | null;
    featured_image_height?: number | null;
    featured_image_url?: string | null;
    featured_image_variants?: Record<string, unknown> | null;
    featured_image_width?: number | null;
    focus_keyword?: string | null;
    keywords?: string[] | null;
    published_at: string;
    reading_time_minutes?: number | null;
    seo_description?: string | null;
    seo_title?: string | null;
    title: string;
    updated_at?: string | null;
    videoUploadDate?: string | null;
    video_upload_date?: string | null;
    word_count?: number | null;
  };
  postUrl: string;
};

export function isOrganizationBlogAuthor({
  authorName,
  hasAuthorHub,
  merchantBusinessName,
  postAuthorName,
}: {
  authorName: string;
  hasAuthorHub: boolean;
  merchantBusinessName: string;
  postAuthorName?: string | null;
}): boolean {
  if (!postAuthorName?.trim()) {
    return true;
  }
  return (
    !hasAuthorHub &&
    authorName.trim().toLowerCase() ===
      merchantBusinessName.trim().toLowerCase()
  );
}

export function buildBlogPostStructuredData({
  catalogPrices,
  author,
  baseUrl,
  blogIndexUrl,
  content,
  merchant,
  post,
  postUrl,
}: BlogPostStructuredDataInput) {
  const organizationSchema = buildBlogOrganizationSchema(merchant, baseUrl);
  const organizationId =
    typeof organizationSchema['@id'] === 'string'
      ? organizationSchema['@id']
      : buildBlogOrganizationId(baseUrl);
  const blogImageUrls = getBlogStructuredDataImageUrls(post);
  const blogImages = getBlogStructuredDataImages(post);
  // FAQ/excerpt/SEO inputs are plain text; resolve tokens then decode the
  // sanitizer entities so JSON-LD stores literal text (shared with metadata).
  const resolvePriceText = (text: string) =>
    resolveBlogCatalogPlainText(text, catalogPrices);
  const faqSchema = generateFaqPageSchema(
    extractBlogFaqItems(content).map((item) => ({
      question: resolvePriceText(item.question),
      answer: resolvePriceText(item.answer),
    }))
  );
  const schemaDescription = resolvePriceText(
    post.seo_description || post.excerpt || getBlogPostTextPreview(post.content)
  );
  const title = post.seo_title || post.title;
  const hasAuthorHub = Boolean(
    post.author_name?.trim() &&
      hasBlogAuthorPage(post.author_name, merchant.slug)
  );
  const isOrganizationAuthor = author.type
    ? author.type === 'Organization'
    : isOrganizationBlogAuthor({
        authorName: author.name,
        hasAuthorHub,
        merchantBusinessName: merchant.business_name,
        postAuthorName: post.author_name,
      });
  const videoMetadata = buildBlogVideoMetadata({
    authorName: author.name,
    authorType: isOrganizationAuthor ? 'Organization' : 'Person',
    content,
    description: schemaDescription,
    postUrl,
    publisherName: merchant.business_name,
    title,
    videoUploadDate: post.video_upload_date ?? post.videoUploadDate ?? null,
  });

  const blogSchema = generateBlogPostSchema({
    title,
    description: schemaDescription,
    url: postUrl,
    ...(blogImages.length > 0 ? { imageObjects: blogImages } : {}),
    ...(blogImageUrls.length > 0 ? { imageUrls: blogImageUrls } : {}),
    datePublished: post.published_at,
    dateModified: post.updated_at ?? undefined,
    author: {
      type: isOrganizationAuthor ? 'Organization' : 'Person',
      name: author.name,
      id: isOrganizationAuthor ? organizationId : author.id,
      url: author.url,
      jobTitle: isOrganizationAuthor
        ? undefined
        : (post.author_title ?? undefined),
      description: post.author_bio ?? undefined,
      sameAs:
        !isOrganizationAuthor && post.author_name
          ? getBlogAuthorSameAs(post.author_name, merchant.slug)
          : [],
      image: author.image,
    },
    publisher: {
      id: organizationId,
      name: merchant.business_name,
      logo: merchant.logo_url || `${baseUrl}/logo.png`,
      url: baseUrl,
      sameAs: buildBlogPublisherSameAs(
        merchant.social_media,
        merchant.business_name
      ),
    },
    wordCount: post.word_count ?? undefined,
    keywords: resolveBlogPostKeywords(post),
    category: post.category ?? undefined,
    readingTime:
      resolveBlogReadingTimeMinutes({
        content: post.content ?? content,
        reading_time_minutes: post.reading_time_minutes,
        word_count: post.word_count,
      }) ?? undefined,
    blogId: `${blogIndexUrl}#blog`,
  });

  if (post.category?.trim().toLowerCase() === 'tech news') {
    blogSchema['@type'] = 'NewsArticle';
  }

  return {
    blogSchema,
    breadcrumbSchema: generateBreadcrumbSchema([
      {
        name: merchant.business_name,
        url: baseUrl,
      },
      {
        name: 'Blog',
        url: blogIndexUrl,
      },
      {
        name: post.title,
        url: postUrl,
      },
    ]),
    faqSchema,
    organizationSchema,
    videoMetadata,
  };
}

function stripSchemaContext(
  schema: Record<string, unknown>
): Record<string, unknown> {
  const { '@context': _context, ...rest } = schema;
  return rest;
}

const PUBLISHER_FALLBACK_KEYS = ['logo', 'name', 'url', 'sameAs'] as const;

function collapseOrganizationRef(
  value: unknown,
  organizationId: string,
  targetOrgNode?: Record<string, unknown>
): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return value;
  }
  const record = value as Record<string, unknown>;
  if (record['@id'] !== organizationId) {
    return value;
  }
  if (targetOrgNode) {
    for (const key of PUBLISHER_FALLBACK_KEYS) {
      if (targetOrgNode[key] === undefined && record[key] !== undefined) {
        targetOrgNode[key] = record[key];
      }
    }
  }
  return { '@id': organizationId };
}

function isGraphNode(node: Record<string, unknown>): node is JsonLdGraphNode {
  return (
    typeof node['@type'] === 'string' ||
    Array.isArray(node['@type']) ||
    typeof node['@id'] === 'string'
  );
}

/**
 * Combine `organizationSchema` and `blogSchema` into one `@graph` where
 * `https://...#organization` is defined exactly once and referenced by `@id`
 * from `publisher` (and `author` for organization-authored posts), preserving
 * fallback publisher metadata (such as default logo) when absent from the org.
 */
export function buildBlogPostSchemaGraph(
  structuredData: Pick<
    ReturnType<typeof buildBlogPostStructuredData>,
    'blogSchema' | 'organizationSchema'
  >
): JsonLdGraphData {
  const orgNode = { ...stripSchemaContext(structuredData.organizationSchema) };
  const organizationId =
    typeof orgNode['@id'] === 'string' && orgNode['@id'].length > 0
      ? orgNode['@id']
      : '';

  const blogNode: Record<string, unknown> = stripSchemaContext(
    structuredData.blogSchema
  );
  if (organizationId) {
    if ('publisher' in blogNode) {
      blogNode.publisher = collapseOrganizationRef(
        blogNode.publisher,
        organizationId,
        orgNode
      );
    }
    if ('author' in blogNode) {
      blogNode.author = collapseOrganizationRef(
        blogNode.author,
        organizationId
      );
    }
  }

  return {
    '@context': 'https://schema.org',
    '@graph': [orgNode, blogNode].filter(isGraphNode),
  };
}
