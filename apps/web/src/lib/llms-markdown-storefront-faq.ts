import { resolveStorefrontFaqItems } from '@/app/(storefront)/[slug]/(content)/faq/resolve-faq-items';
import type { CachedMerchant } from '@/lib/cached-data';
import type { FAQItem } from '@/types/faq';

export type StorefrontFaqSource = Omit<CachedMerchant, 'faq_items'> & {
  faq_items?: unknown;
};

export function getStorefrontFaqItems(
  merchant: StorefrontFaqSource
): FAQItem[] {
  return resolveStorefrontFaqItems(merchant);
}
