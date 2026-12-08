import type { SeoTitleSeparator } from '@baci/shared';
import type { Metadata } from 'next';
import type { CategoryNavItem } from '@/lib/cached-categories';
import { buildStorefrontMetadataTitle } from '@/lib/storefront-metadata-title';
import { buildFactualStorefrontDescription } from '@/lib/storefront-seo/build-factual-storefront-description';
import { buildHomeSeoDecision } from '@/lib/storefront-seo/build-home-seo-decision';
import { toNextRobotsMetadata } from '@/lib/storefront-seo/to-next-robots-metadata';
import { buildStorefrontTwitterMetadata } from '@/lib/storefront-twitter-metadata';
import { buildGenericStorefrontHomeTitle } from './page-metadata';

export function buildStorefrontLanguageAlternates(
  baseUrl: string,
  country: string | null | undefined
): Record<string, string> {
  const languages: Record<string, string> = { 'x-default': baseUrl };
  const normalizedCountry = country?.trim().toUpperCase();
  if (normalizedCountry && /^[A-Z]{2}$/.test(normalizedCountry)) {
    languages[`en-${normalizedCountry}`] = baseUrl;
  }
  return languages;
}

export function buildGenericStorefrontHomeMetadata(input: {
  baseUrl: string;
  businessName: string;
  categories?: readonly Pick<CategoryNavItem, 'name'>[];
  country?: string | null;
  explicitSeparator?: SeoTitleSeparator;
  faviconAppleTouchUrl?: string | null;
  faviconPng32Url?: string | null;
  faviconSvgUrl?: string | null;
  isPublished?: boolean | null;
  logoUrl?: string | null;
  separator: SeoTitleSeparator;
  siteDescription?: string | null;
  siteTagline?: string | null;
  siteTitle?: string | null;
  socialMedia?: Record<string, string | null | undefined> | null;
}): Metadata {
  const rawHomeTitle = buildGenericStorefrontHomeTitle({
    businessName: input.businessName,
    categories: input.categories,
    separator: input.explicitSeparator,
    siteTagline: input.siteTagline,
    siteTitle: input.siteTitle,
  });
  const { metadataTitle, title } = buildStorefrontMetadataTitle({
    separator: input.separator,
    title: rawHomeTitle,
    fallback: input.businessName?.trim() || 'Online Store',
  });
  const description = buildFactualStorefrontDescription({
    businessName: input.businessName,
    siteDescription: input.siteDescription,
    siteTagline: input.siteTagline,
    categoryName: null,
    country: input.country,
  });
  const robots = toNextRobotsMetadata(
    buildHomeSeoDecision({
      isPublished: input.isPublished === true,
      canonicalUrl: input.baseUrl,
      merchantName: input.businessName ?? null,
    })
  );

  const iconUrl = input.faviconSvgUrl || input.faviconPng32Url || undefined;
  const icons =
    iconUrl || input.faviconPng32Url || input.faviconAppleTouchUrl
      ? {
          ...(iconUrl ? { icon: iconUrl } : {}),
          ...(input.faviconPng32Url ? { shortcut: input.faviconPng32Url } : {}),
          ...(input.faviconAppleTouchUrl
            ? { apple: input.faviconAppleTouchUrl }
            : {}),
        }
      : undefined;

  return {
    metadataBase: new URL(input.baseUrl),
    title: metadataTitle,
    description,
    alternates: {
      canonical: input.baseUrl,
      languages: buildStorefrontLanguageAlternates(
        input.baseUrl,
        input.country
      ),
    },
    robots,
    openGraph: {
      title,
      description,
      url: input.baseUrl,
      type: 'website',
      siteName: input.businessName,
      ...(input.logoUrl && {
        images: [{ url: input.logoUrl, alt: `${input.businessName} logo` }],
      }),
    },
    twitter: buildStorefrontTwitterMetadata({
      baseUrl: input.baseUrl,
      businessName: input.businessName,
      description,
      images: input.logoUrl ? [input.logoUrl] : [],
      socialMedia: input.socialMedia,
      title,
    }),
    ...(icons ? { icons } : {}),
  };
}
