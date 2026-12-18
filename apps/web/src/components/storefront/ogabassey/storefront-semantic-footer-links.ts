import type { MerchantData } from '@/hooks/merchant/types';
import {
  buildMerchantTrustProfile,
  hasPublishableReturnsPolicy,
  hasPublishableShippingPolicy,
  hasPublishableWarrantyPolicy,
} from '@/lib/storefront-trust/build-merchant-trust-profile';
import {
  buildFooterCategoryLinks,
  MAX_FOOTER_CATEGORY_LINKS,
  type SemanticFooterLink,
} from './build-footer-category-links';

export {
  buildFooterCategoryLinks,
  MAX_FOOTER_CATEGORY_LINKS,
  type SemanticFooterLink,
};

function normalizeFooterBasePath(basePath: string): string {
  const normalized = basePath.trim().replace(/\/+$/g, '');
  return normalized === '/' ? '' : normalized;
}

export function buildSemanticFooterFallbackLinks(
  basePath: string,
  merchant: MerchantData | undefined
): SemanticFooterLink[] {
  const trustProfile = merchant
    ? buildMerchantTrustProfile(merchant, normalizeFooterBasePath(basePath))
    : null;
  const policyLinks: SemanticFooterLink[] = [
    trustProfile && hasPublishableReturnsPolicy(trustProfile)
      ? ['Returns', '/returns']
      : null,
    trustProfile && hasPublishableShippingPolicy(trustProfile)
      ? ['Shipping', '/shipping']
      : null,
    trustProfile && hasPublishableWarrantyPolicy(trustProfile)
      ? ['Warranty', '/warranty']
      : null,
  ].filter((link): link is SemanticFooterLink => link !== null);

  return [
    ['About Us', '/about'],
    ['All Products', '/products'],
    ['Swap / Trade-in', '/swap'],
    ['IMEI Checker', '/imei-check'],
    ['Repairs', '/repairs'],
    ['For Business', '/business'],
    ['Blog', '/blog'],
    ['Track Order', '/track-order'],
    ['Contact Us', '/contact'],
    ['FAQ', '/faq'],
    ...policyLinks,
    ['Terms of Service', '/terms'],
    ['Privacy Policy', '/privacy'],
  ];
}
