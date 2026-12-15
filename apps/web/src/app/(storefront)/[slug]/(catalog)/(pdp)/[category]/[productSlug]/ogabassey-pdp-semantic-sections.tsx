import { ProductSemanticSections } from '@/components/storefront/ogabassey/seo/product-semantic-sections';
import type { Product } from '@/lib/products';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import type { EligibleHubProductInput } from '@/lib/storefront-content/eligible-hub-destinations';
import {
  loadPriceBandDestinationPoolSafely,
  type PriceBandDestinationProduct,
} from '@/lib/storefront-content/load-price-band-destination-pool-safely';
import {
  buildCompareLinkGraph,
  MAX_PRODUCT_COMPARE_LINKS,
} from '@/lib/storefront-link-modules/compare-link-graph';
import { buildProductContextParagraphs } from '@/lib/storefront-product/build-product-context-paragraphs';
import { buildProductPdpFaqContent } from '@/lib/storefront-product/build-product-pdp-faqs';
import { buildProductSemanticModel } from '@/lib/storefront-product/build-product-semantic-model';
import {
  getCachedProductSeoLinkData,
  type ProductSeoLinkData,
} from '@/lib/storefront-product/get-cached-product-seo-link-data';
import {
  loadPdpBrandHubEligibilityInventorySafely,
  PDP_BRAND_HUB_ELIGIBILITY_BELOW_FOLD_TIMEOUT_MS,
} from '@/lib/storefront-product/load-pdp-brand-hub-eligibility-inventory-safely';
import { resolveSemanticCandidateStock } from '@/lib/storefront-product/resolve-semantic-candidate-stock';
import { resolveSemanticInventoryTracking } from '@/lib/storefront-product/resolve-semantic-inventory-tracking';
import { buildProductPriceSeoCopy } from '@/lib/storefront-product-price-seo';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';

interface OgabasseyPdpSemanticMerchant {
  business_name?: string | null;
  country?: string | null;
  custom_domain?: string | null;
  id: string;
  payout_currency?: string | null;
  feature_settings?: { blog_enabled?: boolean } | null;
}

export interface OgabasseyPdpSemanticSectionsProps {
  categoryName: string;
  categorySlug: string;
  merchant: OgabasseyPdpSemanticMerchant;
  product: Product;
  productComparePathPrefix: string;
  storeSlug: string;
  storeUrl: string;
  trustProfile?: MerchantTrustProfile;
}

export async function OgabasseyPdpSemanticSections({
  categoryName,
  categorySlug,
  merchant,
  product,
  productComparePathPrefix,
  storeSlug,
  storeUrl,
  trustProfile,
}: OgabasseyPdpSemanticSectionsProps) {
  // Strict, cache-isolated fetch: throws on a transient inventory failure so a
  // link-poor result is never cached (stale-while-revalidate serves last-good).
  // Server components cannot rely on client error boundaries during the initial
  // SSR pass, so cold-cache failures must degrade here before reaching the
  // route error boundary. Warm cache failures serve last-good data via
  // stale-while-revalidate and do not reach this catch.
  let seoLinkData: ProductSeoLinkData;
  let hubEligibilityInventory: EligibleHubProductInput[];
  let priceBandDestinationPool: PriceBandDestinationProduct[] | null;

  try {
    // Start the shortest-budget read first when the connection pool is cold.
    [hubEligibilityInventory, seoLinkData, priceBandDestinationPool] =
      await Promise.all([
        loadPdpBrandHubEligibilityInventorySafely({
          merchantId: merchant.id,
          categorySlug,
          productBrand: product.brand,
          timeoutMs: PDP_BRAND_HUB_ELIGIBILITY_BELOW_FOLD_TIMEOUT_MS,
        }),
        getCachedProductSeoLinkData({
          blogEnabled: Boolean(merchant.feature_settings?.blog_enabled),
          categorySlug,
          merchantId: merchant.id,
          productBrand: product.brand,
          productId: String(product.id || ''),
          productName: product.name,
          productSlug: product.slug || String(product.id || ''),
          storeSlug,
        }),
        loadPriceBandDestinationPoolSafely({
          merchantId: merchant.id,
          merchantSlug: storeSlug,
          categorySlug,
        }),
      ]);
  } catch (error) {
    console.warn('Failed to load Ogabassey PDP semantic links', {
      merchantId: merchant.id,
      categorySlug,
      productId: product.id,
      error,
    });
    return null;
  }

  const { inventory, guidePosts, priorityGuidePostSlugs } = seoLinkData;
  const currentProduct = {
    id: String(product.id || ''),
    slug: product.slug || String(product.id),
    name: product.name,
    brand: product.brand,
    condition: product.condition,
    price: product.price,
    stock: resolveSemanticCandidateStock(product),
    category_id: product.category_id ?? product.categories?.id ?? null,
    category_slug: product.category_slug ?? categorySlug,
    product_key_specs: product.product_key_specs,
    manage_stock: resolveSemanticInventoryTracking(product),
    has_condition_offers: product.has_condition_offers,
  };
  const compareInventory = inventory.some(
    (candidate) => candidate.slug === currentProduct.slug
  )
    ? inventory
    : [currentProduct, ...inventory];
  const productCompareLinks =
    product.status === 'archived'
      ? []
      : buildCompareLinkGraph({
          storeUrl,
          categorySlug,
          categoryName,
          products: compareInventory,
          productsAreKnownActive: true,
          anchorProductSlug: currentProduct.slug,
          maxLinks: MAX_PRODUCT_COMPARE_LINKS,
        });
  const merchantCurrency = resolveMerchantCurrencyConfig(merchant).code;
  const semanticModel = buildProductSemanticModel({
    storeUrl,
    merchantBusinessName: merchant.business_name || 'Baci Store',
    categorySlug,
    categoryName,
    countryCode: merchant.country,
    merchantCurrency,
    currentProduct,
    inventory,
    priceBandInventory: priceBandDestinationPool ?? [],
    hubEligibilityInventory,
    guidePosts,
    priorityGuidePostSlugs,
  });
  const priceSeoCopy = buildProductPriceSeoCopy({
    product,
    merchantDisplayName: merchant.business_name || 'Baci Store',
    categoryName,
    currency: merchantCurrency,
    country: merchant.country,
  });
  const faqContent = buildProductPdpFaqContent({
    product,
    merchantDisplayName: merchant.business_name || 'Baci Store',
    categoryName,
    currency: merchantCurrency,
    country: merchant.country,
    trustProfile,
  });

  return (
    <ProductSemanticSections
      model={{
        ...semanticModel,
        priceRows: faqContent.priceRows,
        faqs: faqContent.faqs,
        contextParagraphs: buildProductContextParagraphs({
          categoryName,
          categorySlug,
          currentProduct,
          displayPriceText: priceSeoCopy.priceText,
          merchantBusinessName: merchant.business_name || 'Baci Store',
          semanticModel,
        }),
      }}
      productCompareLinks={productCompareLinks}
      productComparePathPrefix={productComparePathPrefix}
      merchantName={merchant.business_name || 'Baci Store'}
      productName={product.name}
    />
  );
}
