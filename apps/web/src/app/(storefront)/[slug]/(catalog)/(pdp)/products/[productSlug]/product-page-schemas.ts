import { generateStorefrontProductSchema } from '@/lib/generate-storefront-product-schema';
import { isKorapayConfigured } from '@/lib/korapay';
import { isPaystackConfigured } from '@/lib/paystack';
import {
  buildStorefrontAcceptedPaymentMethods,
  generateBreadcrumbSchema,
  generateFAQSchema,
} from '@/lib/seo-utils';
import type { FAQItem } from '@/types/faq';
import type { ProductPageRuntimeProps } from './product-page-types';

interface BuildProductPageSchemasInput {
  baseUrl: string;
  categoryName: string;
  categorySlug: string;
  currency: string;
  merchant: ProductPageRuntimeProps['merchant'];
  product: ProductPageRuntimeProps['product'];
  productFaqs?: FAQItem[];
  productUrl: string;
  trustProfile: ReturnType<
    typeof import('@/lib/storefront-trust/build-merchant-trust-profile').buildMerchantTrustProfile
  >;
}

/**
 * Builds the product, breadcrumb, and optional FAQ JSON-LD schemas for the
 * critical `/products/[productSlug]` PDP shell without awaiting deferred reads.
 */
export function buildProductPageSchemas({
  baseUrl,
  categoryName,
  categorySlug,
  currency,
  merchant,
  product,
  productFaqs,
  productUrl,
  trustProfile,
}: BuildProductPageSchemasInput) {
  const productSchema = generateStorefrontProductSchema(
    product,
    merchant.business_name || 'Baci Store',
    currency,
    merchant.country || 'NG',
    merchant.logo_url,
    trustProfile,
    {
      acceptedPaymentMethods: buildStorefrontAcceptedPaymentMethods(merchant, {
        korapayConfigured: isKorapayConfigured(),
        paystackConfigured: isPaystackConfigured(),
        currency,
      }),
      merchantBaseUrl: baseUrl,
      productUrl,
    }
  );
  const breadcrumbSchema = generateBreadcrumbSchema([
    { name: merchant.business_name || 'Home', url: baseUrl },
    { name: categoryName, url: `${baseUrl}/${categorySlug}` },
    { name: product.name, url: productUrl },
  ]);
  const faqSchema =
    productFaqs && productFaqs.length > 0
      ? generateFAQSchema(productFaqs)
      : null;

  return { breadcrumbSchema, faqSchema, productSchema };
}
