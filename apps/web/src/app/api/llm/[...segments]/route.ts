import {
  getAgentRequestHostname,
  getAgentRequestPort,
  isPlatformAgentHost,
  resolveStorefrontAgentMerchant,
} from '@/lib/agentic/resolve-storefront-agent-merchant';
import { buildAgentDiscoveryDisabledResponse } from '@/lib/agentic/storefront-agent-discovery-response';
import {
  type CachedMerchant,
  getCachedBlogListing,
  getCachedBlogPost,
  getCachedCategoryPageData,
  getCachedProductWithDetails,
  getMerchantByIdentifier,
} from '@/lib/cached-data';
import {
  buildBlogIndexMarkdown,
  buildBlogPostMarkdown,
  buildCategoryMarkdown,
  buildProductMarkdown,
  buildStorefrontAboutMarkdown,
  buildStorefrontContactMarkdown,
  buildStorefrontFaqMarkdown,
  buildStorefrontHomeMarkdown,
  notFoundMarkdownResponse,
  unavailableMarkdownResponse,
} from '@/lib/llms-markdown';
import {
  filterPublicBlogCategories,
  filterPublicBlogPosts,
} from '@/lib/public-blog-content-quality';
import { matchesStorefrontProductCategorySection } from '@/lib/storefront-agent-urls';
import { isStorefrontAgentDiscoveryAllowed } from '@/lib/storefront-brand-settings';
import { buildProductCanonicalUrl } from '@/lib/storefront-product-canonical-url';
import { StorefrontReadUnavailableError } from '@/lib/storefront-read-result';
import { evaluateStorefrontSlugSafety } from '@/lib/storefront-slug-safety';
import {
  createStorefrontMarkdownResponder,
  type StorefrontMarkdownResponder,
} from './storefront-markdown-responder';

function notFound() {
  return notFoundMarkdownResponse(
    '# Not Found\n\nThe requested page could not be found.\n',
    { noStore: true }
  );
}

function matchesHostMerchantSegment(
  requestedSlug: string,
  hostMerchant: Pick<CachedMerchant, 'slug' | 'custom_domain'>,
  hostname: string
): boolean {
  const normalizedSegment = requestedSlug
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');
  const merchantSlug = hostMerchant.slug?.trim().toLowerCase();
  const merchantDomain = hostMerchant.custom_domain
    ?.trim()
    .toLowerCase()
    .replace(/^www\./, '');
  return (
    (Boolean(merchantSlug) && normalizedSegment === merchantSlug) ||
    (Boolean(merchantDomain) && normalizedSegment === merchantDomain) ||
    normalizedSegment === hostname
  );
}

function unavailable() {
  return unavailableMarkdownResponse('# Temporarily Unavailable\n');
}

/**
 * Unified LLM markdown endpoint.
 *
 * Replaces per-page `.md` route handlers that previously lived inside the
 * `(storefront)/[slug]/` route tree. Those directory names (e.g.
 * `index.html.md/`) caused a Next.js routing collision with the dynamic
 * `[category]` segment, breaking the storefront homepage on custom domains.
 *
 * The proxy rewrites `.md` requests to this handler:
 *   /ogabassey/index.html.md  →  /api/llm/ogabassey
 *   /ogabassey/about.md       →  /api/llm/ogabassey/about
 *   /ogabassey/blog/post.md   →  /api/llm/ogabassey/blog/post
 *   /ogabassey/shoes/index.html.md → /api/llm/ogabassey/shoes
 *   /ogabassey/shoes/nike.md  →  /api/llm/ogabassey/shoes/nike
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ segments: string[] }> }
) {
  try {
    return await handleLlmRequest(request, context);
  } catch (err) {
    // A storefront read that could not produce the COMPLETE payload must fail
    // CLOSED as retryable, never as a 404 (PR4b review r5). The blanket catch
    // below used to convert every throw into "Not Found", which would tell
    // crawlers and LLM ingesters that a perfectly valid category does not
    // exist — deindexing it on a transient database blip. Serving a partial
    // catalogue would be worse still, so the read throws and we answer 503.
    if (err instanceof StorefrontReadUnavailableError) {
      console.error('[LLM API] Storefront read unavailable', err.failure);
      return unavailable();
    }

    console.error('[LLM API] Unhandled error', err);
    return unavailable();
  }
}

function buildCanonicalLlmOrigin(request: Request, hostname: string): string {
  const requestUrl = new URL(request.url);
  const resolvedHostname = (hostname || requestUrl.hostname).toLowerCase();
  const isLocalhostHost =
    resolvedHostname === 'localhost' ||
    resolvedHostname === '127.0.0.1' ||
    resolvedHostname === '::1' ||
    resolvedHostname === '[::1]' ||
    resolvedHostname.endsWith('.localhost');
  const protocol = isLocalhostHost ? requestUrl.protocol : 'https:';
  const validPort = getAgentRequestPort(request);
  const authority = validPort
    ? `${resolvedHostname}:${validPort}`
    : resolvedHostname;
  return `${protocol}//${authority}`;
}

async function handleLlmRequest(
  request: Request,
  context: { params: Promise<{ segments: string[] }> }
) {
  const { segments } = await context.params;

  // Minimum: /api/llm/[slug]
  if (segments.length === 0) {
    return notFound();
  }

  const slug = segments[0];
  if (!evaluateStorefrontSlugSafety(slug).safe) {
    return notFound();
  }
  const hostname = getAgentRequestHostname(request);
  const origin = buildCanonicalLlmOrigin(request, hostname);
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || 'usebaci.com';

  const isPlatformHost = isPlatformAgentHost(hostname, rootDomain);
  let merchant: CachedMerchant | null = null;
  if (!isPlatformHost) {
    const resolved = await resolveStorefrontAgentMerchant(request);
    if (resolved.lookupFailed) {
      return unavailable();
    }
    if (
      !resolved.merchant ||
      !matchesHostMerchantSegment(slug, resolved.merchant, hostname)
    ) {
      return notFound();
    }
    merchant = resolved.merchant;
  } else {
    merchant = await getMerchantByIdentifier(slug);
    if (!merchant) {
      return notFound();
    }
  }

  if (!isStorefrontAgentDiscoveryAllowed(merchant)) {
    return buildAgentDiscoveryDisabledResponse({
      contentType: 'text/markdown',
    });
  }

  const merchantSlug = merchant.slug || slug;
  const baseUrl = isPlatformHost ? `${origin}/${merchantSlug}` : origin;
  const storefrontMarkdown = createStorefrontMarkdownResponder(request);

  // 1 segment: /api/llm/[slug] → storefront home
  if (segments.length === 1) {
    return storefrontMarkdown(
      buildStorefrontHomeMarkdown(merchant, baseUrl),
      baseUrl
    );
  }

  const page = segments[1];

  // 2 segments: /api/llm/[slug]/[page]
  if (segments.length === 2) {
    switch (page.toLowerCase()) {
      case 'about':
        return storefrontMarkdown(
          buildStorefrontAboutMarkdown(merchant, baseUrl),
          `${baseUrl}/about`
        );

      case 'contact':
        if (
          !merchant.pages?.contact &&
          !merchant.support_email?.trim() &&
          !merchant.support_phone?.trim()
        )
          return notFound();
        return storefrontMarkdown(
          buildStorefrontContactMarkdown(merchant, baseUrl),
          `${baseUrl}/contact`
        );

      case 'faq': {
        return storefrontMarkdown(
          buildStorefrontFaqMarkdown(merchant, baseUrl),
          `${baseUrl}/faq`
        );
      }

      case 'blog': {
        const data = await getCachedBlogListing(merchantSlug);
        const publicPosts = data ? filterPublicBlogPosts(data.posts) : [];
        if (!data || publicPosts.length === 0) return notFound();
        return storefrontMarkdown(
          buildBlogIndexMarkdown(
            data.merchant,
            baseUrl,
            publicPosts,
            filterPublicBlogCategories(data.categories)
          ),
          `${baseUrl}/blog`
        );
      }

      default:
        // Treat as category. Over-long / repeatedly-encoded bot segments can
        // never match; bail before getCachedCategoryPageData ->
        // getCachedCategoryPageShellData (local `'use cache'`, keyed on the
        // category segment) runs with an unbounded key. (slug is already
        // bounded by the getMerchantByIdentifier check above.)
        if (!evaluateStorefrontSlugSafety(page).safe) {
          return notFound();
        }
        return serveCategoryMarkdown(
          merchant,
          merchantSlug,
          baseUrl,
          page,
          storefrontMarkdown
        );
    }
  }

  // 3 segments: /api/llm/[slug]/[section]/[item]
  if (segments.length === 3) {
    const section = segments[1];
    const item = segments[2];

    // Over-long / repeatedly-encoded bot segments can never match; bail before
    // the item keys getCachedBlogPost / getCachedProductWithDetails (both
    // `'use cache'`) with an unbounded value.
    if (
      !evaluateStorefrontSlugSafety(section).safe ||
      !evaluateStorefrontSlugSafety(item).safe
    ) {
      return notFound();
    }

    if (section.toLowerCase() === 'blog') {
      const data = await getCachedBlogPost(merchantSlug, item);
      if (!data) return notFound();
      return storefrontMarkdown(
        buildBlogPostMarkdown(data.merchant, baseUrl, data.post),
        `${baseUrl}/blog/${item}`
      );
    }

    // section = category (or 'products'), item = product slug
    const product = await getCachedProductWithDetails(merchant.id, item);
    if (!product) return notFound();
    if (!matchesStorefrontProductCategorySection(section, product)) {
      return notFound();
    }
    return storefrontMarkdown(
      buildProductMarkdown(merchant, baseUrl, product),
      buildProductCanonicalUrl(baseUrl, product)
    );
  }

  return notFound();
}

async function serveCategoryMarkdown(
  merchant: NonNullable<Awaited<ReturnType<typeof getMerchantByIdentifier>>>,
  slug: string,
  origin: string,
  category: string,
  storefrontMarkdown: StorefrontMarkdownResponder
) {
  const data = await getCachedCategoryPageData(merchant.id, category, slug);
  if (!data || !Array.isArray(data.products) || data.products.length === 0) {
    return notFound();
  }
  return storefrontMarkdown(
    buildCategoryMarkdown(merchant, origin, category, data),
    `${origin}/${category}`
  );
}
