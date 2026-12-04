import type { MetadataRoute } from 'next';
import {
  hasImeiServicePages,
  IMEI_SERVICE_PAGES,
} from '@/config/imei-service-pages';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { hasPublishableFaqContent } from '@/lib/has-publishable-faq-content';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { hasAnyRenderedAboutField } from '@/types/about-page';
import { hasPublishableContactInfo } from './has-publishable-contact-info';
import { isStorefrontStaticSitemapEligible } from './is-storefront-static-sitemap-eligible';
import type { SitemapStaticMerchant } from './sitemap-static-merchant';

function hasNonEmptyText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

export function getStaticSitemapEntries({
  merchant,
  storeUrl,
}: {
  merchant: SitemapStaticMerchant;
  storeUrl: string;
}): MetadataRoute.Sitemap {
  if (!isStorefrontStaticSitemapEligible(merchant, storeUrl)) {
    return [];
  }

  const lastModified = merchant.updated_at
    ? new Date(merchant.updated_at)
    : undefined;

  const entries: MetadataRoute.Sitemap = [
    { url: storeUrl, lastModified, changeFrequency: 'daily', priority: 1 },
    {
      url: `${storeUrl}/products`,
      lastModified,
      changeFrequency: 'daily',
      priority: 0.9,
    },
  ];

  if (hasImeiServicePages(merchant)) {
    // These routes change with releases, independently of merchant profile edits.
    const checkerUrl = `${storeUrl}/imei-check`;
    entries.push(
      { url: checkerUrl },
      ...IMEI_SERVICE_PAGES.map(({ slug }) => ({
        url: `${checkerUrl}/${slug}`,
      }))
    );
  }

  if (hasPublishableFaqContent(merchant)) {
    entries.push({
      url: `${storeUrl}/faq`,
      lastModified,
      changeFrequency: 'monthly',
      priority: 0.5,
    });
  }

  const hasAbout =
    merchant.template_id === OGABASSEY_TEMPLATE_ID ||
    (merchant.about_page != null &&
      typeof merchant.about_page === 'object' &&
      hasAnyRenderedAboutField(merchant.about_page)) ||
    hasNonEmptyText(merchant.pages?.about);

  if (hasAbout) {
    entries.push({
      url: `${storeUrl}/about`,
      lastModified,
      changeFrequency: 'monthly',
      priority: 0.6,
    });
  }

  const trustProfile = buildMerchantTrustProfile(merchant, storeUrl);
  const hasContact = hasPublishableContactInfo(merchant, trustProfile);

  if (hasContact) {
    entries.push({
      url: `${storeUrl}/contact`,
      lastModified,
      changeFrequency: 'monthly',
      priority: 0.6,
    });
  }

  return entries;
}
