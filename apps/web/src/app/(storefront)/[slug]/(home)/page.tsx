import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OgabasseyHomeCriticalShell } from '@/app/(storefront)/ogabassey/ogabassey-home-critical-shell';
import { resolveOgabasseyHomeHeroShell } from '@/app/(storefront)/ogabassey/ogabassey-home-hero-shell-data';
import {
  getSettledCanonicalOgabasseyHomeStateBox,
  hydrateSettledCanonicalOgabasseyHomeStateFromParams,
  isDeferredCommittedLcpToRoute,
  markStorefrontPageParams,
  peekSettledCanonicalOgabasseyHomeState,
  recordSettledCanonicalOgabasseyHomeState,
  type SettledCanonicalOgabasseyHomeState,
  settleCanonicalOgabasseyHomeMerchant,
} from '@/app/(storefront)/ogabassey/ogabassey-home-settled-state';
import { OGABASSEY_URL } from '@/config/ogabassey';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { getStorefrontNavigationCategories } from '@/lib/cached-categories';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { buildStoreUrl } from '@/lib/store-url';
import {
  resolveExplicitStorefrontSeoTitleSeparator,
  resolveStorefrontSeoTitleSeparator,
} from '@/lib/storefront-brand-settings';
import { buildHomeSeoDecision } from '@/lib/storefront-seo/build-home-seo-decision';
import { toNextRobotsMetadata } from '@/lib/storefront-seo/to-next-robots-metadata';
import { isValidMerchantIdentifier } from '@/lib/validation';
import { buildGenericStorefrontHomeMetadata } from './generic-home-metadata';
import {
  getOgabasseyHomePathPrefix,
  isOgabasseyCanonicalDomainSlug,
  isOgabasseyHomeIdentifier,
  OGABASSEY_DOMAIN_IDENTIFIER,
} from './is-ogabassey-home-identifier';
import { OgabasseyHomeCommittedLcp } from './ogabassey-home-committed-lcp';
// Statically imported alongside OgabasseyHomeCommittedLcp so
// renderOgabasseyStaticHomePage returns a synchronous RSC element during
// RenderStage.Static; GenericStorefrontHomePage remains dynamically imported.
import { OgabasseyStaticHomePage } from './ogabassey-static-home-page';
import {
  buildOgabasseyStaticHomeMetadata,
  needsStorefrontHomeCategoryFallback,
} from './page-metadata';

function warmOgabasseyHomeHeroShell(): void {
  void resolveOgabasseyHomeHeroShell().catch(() => undefined);
}

export function generateStaticParams(): Array<{ slug: string }> {
  return [OGABASSEY_DOMAIN_IDENTIFIER, OGABASSEY_TEMPLATE_ID].map((slug) => ({
    slug,
  }));
}

async function GenericStorefrontHomeRoute({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { GenericStorefrontHomePage } = await import(
    './generic-storefront-home-page'
  );

  return <GenericStorefrontHomePage params={params} />;
}

function renderOgabasseyStaticHomePage(slug: string) {
  warmOgabasseyHomeHeroShell();

  return (
    <OgabasseyStaticHomePage pathPrefix={getOgabasseyHomePathPrefix(slug)} />
  );
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const stateBox = getSettledCanonicalOgabasseyHomeStateBox(params);
  const { slug } = await params;

  if (isOgabasseyHomeIdentifier(slug)) {
    // On the canonical custom-domain route (ogabassey.com), await the
    // request-memoized hero shell alongside the merchant lookup so
    // metadata-blocking renders (Lighthouse/PSI and bots) and static-stage
    // renders settle both promises before the initial HTML chunk flushes.
    // resolveOgabasseyHomeHeroShell() already catches ordinary errors and
    // returns null while rethrowing Next.js interrupts via unstable_rethrow().
    // On the /ogabassey path route, warm the shell without delaying head tags.
    let merchant: Awaited<ReturnType<typeof getRequestScopedMerchant>>;
    if (isOgabasseyCanonicalDomainSlug(slug)) {
      const [resolvedMerchant, heroShell] = await Promise.all([
        getRequestScopedMerchant(slug),
        resolveOgabasseyHomeHeroShell(),
      ]);
      recordSettledCanonicalOgabasseyHomeState({
        box: stateBox,
        heroShell,
        merchant: resolvedMerchant,
        params,
        slug,
      });
      merchant = resolvedMerchant;
    } else {
      warmOgabasseyHomeHeroShell();
      merchant = await getRequestScopedMerchant(slug);
    }
    const robots = toNextRobotsMetadata(
      buildHomeSeoDecision({
        isPublished: merchant?.is_published === true,
        canonicalUrl: OGABASSEY_URL,
        merchantName: merchant?.business_name ?? null,
      })
    );

    return buildOgabasseyStaticHomeMetadata(robots, merchant);
  }

  // Skip database query for invalid identifiers (like static asset requests)
  if (!isValidMerchantIdentifier(slug)) {
    return {
      title: 'Not Found',
      description: 'The page you are looking for does not exist.',
    };
  }

  // Use request-scoped lookup (deduplicates with layout, retries on transient errors)
  const merchant = await getRequestScopedMerchant(slug);

  if (!merchant) {
    return {
      title: 'Store Not Found',
      description: 'The store you are looking for does not exist.',
    };
  }

  const explicitSeparator =
    resolveExplicitStorefrontSeoTitleSeparator(merchant);
  const categories =
    merchant.id &&
    needsStorefrontHomeCategoryFallback({
      businessName: merchant.business_name,
      separator: explicitSeparator,
      siteTagline: merchant.site_tagline,
      siteTitle: merchant.site_title,
    })
      ? await getStorefrontNavigationCategories(merchant.id)
      : [];
  const socialMedia = merchant.social_media as Record<
    string,
    string | null | undefined
  > | null;

  return buildGenericStorefrontHomeMetadata({
    baseUrl: buildStoreUrl(merchant),
    businessName: merchant.business_name,
    categories,
    country: merchant.country,
    explicitSeparator,
    faviconAppleTouchUrl: merchant.favicon_apple_touch_url,
    faviconPng32Url: merchant.favicon_png_32_url,
    faviconSvgUrl: merchant.favicon_svg_url,
    isPublished: merchant.is_published,
    logoUrl: merchant.logo_url,
    separator: resolveStorefrontSeoTitleSeparator(merchant),
    siteDescription: merchant.site_description,
    siteTagline: merchant.site_tagline,
    siteTitle: merchant.site_title,
    socialMedia,
  });
}

function renderOgabasseyHomeRouteWithOptionalCommittedShell(
  slug: string,
  params: Promise<{ slug: string }>
) {
  if (!isDeferredCommittedLcpToRoute(params)) {
    return renderOgabasseyStaticHomePage(slug);
  }

  return (
    <>
      <div data-ogabassey-home-lcp-shell="true">
        <OgabasseyHomeCriticalShell />
      </div>
      {renderOgabasseyStaticHomePage(slug)}
    </>
  );
}

async function renderStorefrontHomeRouteAsync(
  params: Promise<{ slug: string }>,
  stateBox: SettledCanonicalOgabasseyHomeState
) {
  const { slug } = await params;

  if (isOgabasseyHomeIdentifier(slug)) {
    if (isOgabasseyCanonicalDomainSlug(slug)) {
      const [resolvedMerchant, heroShell] = await Promise.all([
        settleCanonicalOgabasseyHomeMerchant(getRequestScopedMerchant(slug)),
        resolveOgabasseyHomeHeroShell(),
      ]);
      recordSettledCanonicalOgabasseyHomeState({
        box: stateBox,
        heroShell,
        merchant: resolvedMerchant,
        params,
        slug,
      });
    }

    return renderOgabasseyHomeRouteWithOptionalCommittedShell(slug, params);
  }

  return (
    <Suspense fallback={null}>
      <GenericStorefrontHomeRoute params={params} />
    </Suspense>
  );
}

function StorefrontHomeRoute({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const stateBox = getSettledCanonicalOgabasseyHomeStateBox(params);
  const settled =
    hydrateSettledCanonicalOgabasseyHomeStateFromParams(params) ??
    peekSettledCanonicalOgabasseyHomeState();
  if (settled?.slug && isOgabasseyHomeIdentifier(settled.slug)) {
    return renderOgabasseyHomeRouteWithOptionalCommittedShell(
      settled.slug,
      params
    );
  }

  return renderStorefrontHomeRouteAsync(params, stateBox);
}

export default function StorefrontPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  markStorefrontPageParams(params);

  return (
    <>
      <OgabasseyHomeCommittedLcp params={params} />
      <StorefrontHomeRoute params={params} />
    </>
  );
}
