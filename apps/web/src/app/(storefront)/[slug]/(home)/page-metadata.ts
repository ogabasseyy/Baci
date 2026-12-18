import type { SeoTitleSeparator } from '@baci/shared';
import type { Metadata } from 'next';
import {
  OGABASSEY_APPLE_TOUCH_ICON_URL,
  OGABASSEY_DESCRIPTION,
  OGABASSEY_FAVICON_URL,
  OGABASSEY_SOCIAL_IMAGE_FORMAT,
  OGABASSEY_SOCIAL_IMAGE_URL,
  OGABASSEY_TITLE,
  OGABASSEY_TWITTER_HANDLE,
  OGABASSEY_URL,
} from '@/config/ogabassey';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { getBrandMatchedTwitterHandle } from '@/lib/brand-matched-twitter-handle';
import type { CategoryNavItem } from '@/lib/cached-categories';
import { generateMetaDescription } from '@/lib/meta-description';
import { buildStorefrontMetadataTitle } from '@/lib/storefront-metadata-title';
import { mergeStorefrontSmartAppBannerOther } from '@/lib/storefront-smart-app-banner-metadata';

const GENERIC_OFFICIAL_STORE_TITLE_PATTERN =
  /^(?:.+\s*(?:-|\||—|–)\s*)?official online store$/i;

const GENERIC_CATEGORY_NAMES = new Set([
  'all',
  'all products',
  'general',
  'other',
  'products',
  'uncategorized',
]);

const STOREFRONT_HOME_TITLE_MAX_LENGTH = 60;

export function isGenericOfficialStoreTitle(
  value: string | null | undefined
): boolean {
  const trimmed = value?.trim();
  return Boolean(trimmed && GENERIC_OFFICIAL_STORE_TITLE_PATTERN.test(trimmed));
}

export function needsStorefrontHomeCategoryFallback(input: {
  businessName?: string | null;
  separator?: SeoTitleSeparator;
  siteTagline?: string | null;
  siteTitle?: string | null;
}): boolean {
  const customTitle = input.siteTitle?.trim();
  if (customTitle && !isGenericOfficialStoreTitle(customTitle)) {
    return false;
  }

  const businessName = input.businessName?.trim() || '';
  if (!businessName) {
    return false;
  }

  const tagline = input.siteTagline?.trim() || '';
  if (!tagline) {
    return true;
  }

  const separator = input.separator ?? '—';
  const candidate = tagline.toLowerCase().startsWith(businessName.toLowerCase())
    ? tagline
    : `${businessName} ${separator} ${tagline}`;
  return candidate.length > STOREFRONT_HOME_TITLE_MAX_LENGTH;
}

function formatCategoryList(names: string[]): string {
  if (names.length <= 1) {
    return names[0] ?? '';
  }
  if (names.length === 2) {
    return `${names[0]} & ${names[1]}`;
  }
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}

function truncateHomeTitleAtWordBoundary(
  value: string,
  maxLength: number
): string {
  if (value.length <= maxLength) {
    return value;
  }
  const clipped = value.slice(0, maxLength).trimEnd();
  const lastSpace = clipped.lastIndexOf(' ');
  const candidate =
    lastSpace > Math.floor(maxLength * 0.5)
      ? clipped.slice(0, lastSpace).trimEnd()
      : clipped;
  return candidate.replace(/[,;:|—–-]+$/, '').trimEnd() || candidate;
}

/**
 * Resolves a non-generic multi-tenant storefront homepage title:
 * 1. Authored `site_title` (excluding legacy `"Official Online Store"` boilerplate)
 * 2. `${businessName} — ${siteTagline}`
 * 3. `${businessName} — Shop ${topCategories}` (60-char aware)
 * 4. `${businessName}` (or `'Online Store'` if blank)
 */
export function buildGenericStorefrontHomeTitle(input: {
  businessName?: string | null;
  categories?: readonly Pick<CategoryNavItem, 'name'>[];
  separator?: SeoTitleSeparator;
  siteTagline?: string | null;
  siteTitle?: string | null;
}): string {
  const customTitle = input.siteTitle?.trim();
  if (customTitle && !isGenericOfficialStoreTitle(customTitle)) {
    return truncateHomeTitleAtWordBoundary(
      customTitle,
      STOREFRONT_HOME_TITLE_MAX_LENGTH
    );
  }

  const businessName = input.businessName?.trim() || '';
  const tagline = input.siteTagline?.trim() || '';
  const separator = input.separator ?? '—';

  if (tagline) {
    if (!businessName) {
      return truncateHomeTitleAtWordBoundary(
        tagline,
        STOREFRONT_HOME_TITLE_MAX_LENGTH
      );
    }
    const candidate = tagline
      .toLowerCase()
      .startsWith(businessName.toLowerCase())
      ? tagline
      : `${businessName} ${separator} ${tagline}`;
    if (candidate.length <= STOREFRONT_HOME_TITLE_MAX_LENGTH) {
      return candidate;
    }
  }

  const seenCategories = new Set<string>();
  const topCategories: string[] = [];
  for (const category of input.categories ?? []) {
    const trimmed = category.name.trim();
    const normalized = trimmed.toLowerCase();
    if (
      !trimmed ||
      GENERIC_CATEGORY_NAMES.has(normalized) ||
      seenCategories.has(normalized)
    ) {
      continue;
    }
    seenCategories.add(normalized);
    topCategories.push(trimmed);
    if (topCategories.length === 3) {
      break;
    }
  }

  if (businessName && topCategories.length > 0) {
    for (let count = topCategories.length; count >= 1; count -= 1) {
      const candidate = `${businessName} ${separator} Shop ${formatCategoryList(topCategories.slice(0, count))}`;
      if (candidate.length <= STOREFRONT_HOME_TITLE_MAX_LENGTH) {
        return candidate;
      }
    }
    return truncateHomeTitleAtWordBoundary(
      businessName,
      STOREFRONT_HOME_TITLE_MAX_LENGTH
    );
  }

  return businessName
    ? truncateHomeTitleAtWordBoundary(
        businessName,
        STOREFRONT_HOME_TITLE_MAX_LENGTH
      )
    : 'Online Store';
}

export interface OgabasseyStaticHomeMetadataMerchant {
  site_description?: string | null;
  site_title?: string | null;
  social_media?: Record<string, string | null | undefined> | null;
}

export function buildOgabasseyStaticHomeMetadata(
  robots: Metadata['robots'],
  merchant?: OgabasseyStaticHomeMetadataMerchant | null
): Metadata {
  const other = mergeStorefrontSmartAppBannerOther(OGABASSEY_TEMPLATE_ID);
  const customSiteTitle = merchant?.site_title?.trim();
  const preferredTitle =
    customSiteTitle && !isGenericOfficialStoreTitle(customSiteTitle)
      ? customSiteTitle
      : OGABASSEY_TITLE;
  const customSiteDescription = merchant?.site_description?.trim();
  const description = customSiteDescription
    ? generateMetaDescription(customSiteDescription) || OGABASSEY_DESCRIPTION
    : OGABASSEY_DESCRIPTION;
  const twitterHandle =
    getBrandMatchedTwitterHandle(
      'Ogabassey',
      merchant?.social_media?.twitter
    ) ?? OGABASSEY_TWITTER_HANDLE;

  const image = {
    url: OGABASSEY_SOCIAL_IMAGE_URL,
    alt: 'Ogabassey with a laptop, phone and headphones',
  };
  const { metadataTitle, title } = buildStorefrontMetadataTitle({
    fallback: 'Ogabassey',
    title: preferredTitle,
  });

  return {
    metadataBase: new URL(OGABASSEY_URL),
    title: metadataTitle,
    description,
    robots,
    keywords: [
      'Buy Smartphones in Nigeria',
      'Buy Laptops in Nigeria',
      'iPhone Price in Nigeria',
      'Samsung Price in Nigeria',
      'PlayStation 5 Nigeria',
      'MacBook Nigeria',
      'Gadget Store Lagos',
      'Ogabassey',
      'Swap Phones Lagos',
    ],
    applicationName: 'Ogabassey',
    authors: [{ name: 'Ogabassey' }],
    alternates: {
      canonical: OGABASSEY_URL,
      languages: {
        'en-NG': OGABASSEY_URL,
        'x-default': OGABASSEY_URL,
      },
    },
    openGraph: {
      title,
      description,
      url: OGABASSEY_URL,
      type: 'website',
      siteName: 'Ogabassey',
      images: [{ ...image, ...OGABASSEY_SOCIAL_IMAGE_FORMAT }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [image],
      site: twitterHandle,
      creator: twitterHandle,
    },
    icons: {
      icon: OGABASSEY_FAVICON_URL,
      shortcut: OGABASSEY_FAVICON_URL,
      apple: OGABASSEY_APPLE_TOUCH_ICON_URL,
    },
    ...(other ? { other } : {}),
    manifest: null,
  };
}
