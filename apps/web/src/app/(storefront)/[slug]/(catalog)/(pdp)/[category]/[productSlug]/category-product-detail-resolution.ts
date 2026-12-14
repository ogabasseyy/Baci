import { normalizeProductCondition } from '@/components/storefront/ogabassey/types';
import type { VariantAttributeSource } from '@/components/storefront/ogabassey/variant-attributes';
import { normalizeVariantAttributes } from '@/components/storefront/ogabassey/variant-attributes';
import type {
  CachedLegacyProductRedirectTarget,
  CachedMerchant,
} from '@/lib/cached-data';
import {
  getCachedLegacyProductRedirectTarget,
  getCachedProductWithDetails,
} from '@/lib/cached-data';
import { getEffectiveStock } from '@/lib/product-stock';
import type { Product } from '@/lib/products';
import { generateSlug } from '@/lib/seo-utils';
import { normalizeStorefrontProductVariants } from '@/lib/storefront-product-variants';
import { evaluateCategoryProductCanonicalRoute } from './category-product-canonicalization';

export type CategoryProductResult =
  | {
      product: Product;
      categoryMismatch: boolean;
      merchant: CachedMerchant;
      needsValuesRedirect: boolean;
    }
  | {
      merchant: CachedMerchant;
      legacyRedirectTarget: CachedLegacyProductRedirectTarget;
    }
  | null;

export async function resolveCategoryProductForMerchant(
  merchant: CachedMerchant,
  categorySlug: string,
  productSlug: string
): Promise<CategoryProductResult> {
  // The bounded PDP snapshot normalizes identifiers in PostgreSQL, so a
  // mixed-case request resolves here once and redirects to the stored slug.
  const product = await getCachedProductWithDetails(merchant.id, productSlug);

  if (!product) {
    const legacyRedirectTarget = await getCachedLegacyProductRedirectTarget(
      merchant.id,
      productSlug
    );

    return legacyRedirectTarget ? { merchant, legacyRedirectTarget } : null;
  }

  const productWithCat = product as unknown as {
    categories?: {
      id: string;
      name: string;
      slug: string;
      parent_id?: string;
    } | null;
  };
  const joinedCategory = productWithCat.categories;
  const dbCategorySlug = joinedCategory?.slug;
  const dbCategoryName = joinedCategory?.name || product.category;

  const rawImages = Array.isArray(product.images)
    ? (product.images as Array<string | { url: string; alt?: string }>)
    : [];
  const normalizedImages = rawImages.map((image, index) =>
    typeof image === 'string'
      ? { url: image, alt: product.name, order: index }
      : {
          url: image.url,
          alt: image.alt || product.name,
          order: index,
        }
  );
  const primaryImage = normalizedImages[0]?.url || '/placeholder.png';
  const rawVariantAttributes = (product as { variant_attributes?: unknown })
    .variant_attributes as VariantAttributeSource;
  const normalizedVariantAttributes =
    normalizeVariantAttributes(rawVariantAttributes);
  const isArchived = product.status === 'archived';
  const manageStock = isArchived ? true : (product.manage_stock ?? true);
  const effectiveStock = isArchived ? 0 : getEffectiveStock(product);
  const rawVariants = normalizeStorefrontProductVariants(
    product.product_variants,
    {
      merchantId: product.merchant_id || merchant.id,
      productId: product.id,
      parentStock: effectiveStock,
    }
  );

  const productWithCategorySlug: Product = {
    ...product,
    product_key_specs:
      product.product_key_specs as unknown as Product['product_key_specs'],
    description: product.description || '',
    price:
      typeof product.price === 'string'
        ? Number.parseFloat(product.price) || 0
        : product.price,
    compare_at_price:
      typeof product.compare_at_price === 'string'
        ? Number.parseFloat(product.compare_at_price) || undefined
        : product.compare_at_price,
    manage_stock: manageStock,
    stock: effectiveStock,
    stock_quantity: isArchived ? 0 : product.stock_quantity,
    inventory_tracking_policy: isArchived
      ? 'off'
      : product.inventory_tracking_policy,
    effective_policy: isArchived ? 'off' : product.effective_policy,
    image: primaryImage,
    imageLarge: primaryImage,
    imageHint: product.imageHint || product.name,
    images: normalizedImages,
    variant_attributes: normalizedVariantAttributes,
    fulfillmentFields: product.fulfillmentFields || [],
    category: dbCategoryName || product.category,
    category_slug: dbCategorySlug,
    offers: product.product_offers
      ?.filter((offer) => {
        const offerCondition = normalizeProductCondition(offer.condition);
        const productCondition = normalizeProductCondition(product.condition);
        return (
          offerCondition !== undefined &&
          offerCondition !== productCondition &&
          offer.status === 'active'
        );
      })
      .map((offer) => (isArchived ? { ...offer, stock_quantity: 0 } : offer)),
    variants: isArchived
      ? rawVariants.map((variant) => ({
          ...variant,
          stock_quantity: 0,
          inventory_tracking_policy: 'off',
          effective_policy: 'off',
          available_units: 0,
          is_purchasable: false,
        }))
      : rawVariants,
    has_variant_matrix:
      Array.isArray(product.product_variants) &&
      product.product_variants.length > 0,
  } as unknown as Product;

  const productCategorySlug =
    dbCategorySlug ||
    (product.category ? generateSlug(product.category) : null);
  const canonicalRoute = evaluateCategoryProductCanonicalRoute({
    requestedCategorySlug: categorySlug,
    requestedProductSlug: productSlug,
    resolvedCategorySlug: productCategorySlug,
    resolvedProductSlug: product.slug,
  });

  return {
    product: productWithCategorySlug,
    ...canonicalRoute,
    merchant,
  };
}
