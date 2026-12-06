import type { Route } from 'next';
import Image from 'next/image';
import { HoverPrefetchLink } from '@/components/ui/hover-prefetch-link';
import { isInventoryTrackedProduct } from '@/lib/is-inventory-tracked-product';
import { getEffectiveStock } from '@/lib/product-stock';
import { formatMerchantCurrency } from '@/lib/resolve-merchant-currency';
import { getStorefrontProductHref } from '@/lib/storefront-product-href';
import { getProductPriceRange } from '@/lib/storefront-product-price-seo';
import type { BlogRelatedProduct } from './blog-related-product';

type BlogRelatedProductsProps = {
  basePath: string;
  currencySource?: { country?: string | null; payout_currency?: string | null };
  products: BlogRelatedProduct[];
};

const CONDITION_LABELS: Record<string, string> = {
  new: 'Brand New',
  brand_new: 'Brand New',
  open_box: 'Open Box',
  refurbished: 'Refurbished',
  uk_used: 'UK Used',
  used: 'Pre-Owned',
};

function formatConditionLabel(condition?: string | null): string | null {
  if (!condition) return null;
  const normalized = condition
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return CONDITION_LABELS[normalized] ?? null;
}

function extractPrimaryProductImageUrl(
  images?: BlogRelatedProduct['images']
): string | null {
  if (!Array.isArray(images) || images.length === 0) return null;
  const first = images[0];
  const candidate =
    typeof first === 'string'
      ? first.trim()
      : typeof first?.url === 'string'
        ? first.url.trim()
        : '';
  return /^https?:\/\//i.test(candidate) ? candidate : null;
}

function formatRelatedProductPrice(
  product: BlogRelatedProduct,
  currencySource: BlogRelatedProductsProps['currencySource']
) {
  if (!currencySource) return null;

  if (
    product.has_variants === true &&
    product.has_purchasable_variant !== true &&
    (product.variants?.length ?? 0) === 0
  ) {
    return null;
  }

  if (
    product.has_condition_offers === true &&
    product.offers === undefined &&
    product.has_purchasable_condition_offer !== true
  ) {
    return null;
  }

  const range = getProductPriceRange(product);
  if (range) {
    const min = formatMerchantCurrency(range.min, currencySource);
    return range.hasRange
      ? `${min} - ${formatMerchantCurrency(range.max, currencySource)}`
      : min;
  }

  const hasSelectableAlternatives =
    (product.has_variants === true && (product.variants?.length ?? 0) > 0) ||
    (product.has_condition_offers === true &&
      (product.offers?.length ?? 0) > 0);
  if (hasSelectableAlternatives) return null;

  return typeof product.price === 'number' && Number.isFinite(product.price)
    ? formatMerchantCurrency(product.price, currencySource)
    : null;
}

function isRelatedProductUnavailable(product: BlogRelatedProduct) {
  const hasInventorySignal =
    product.manage_stock !== undefined ||
    product.stock !== undefined ||
    product.stock_quantity !== undefined;
  const hasDirectPurchasableVariant =
    product.variants?.some((variant) => getEffectiveStock(variant) > 0) ===
    true;
  const hasDirectPurchasableOffer =
    product.offers?.some((offer) => getEffectiveStock(offer) > 0) === true;
  const hasTrackedInventory = isInventoryTrackedProduct(
    product,
    (product.variants ?? []).map((variant) => ({
      product_id: product.id,
      inventory_tracking_policy: variant.inventory_tracking_policy,
    }))
  );

  const manageStock = product.manage_stock ?? true;
  const hasConfirmedUnavailableVariant =
    product.has_variants === true &&
    product.has_purchasable_variant === false &&
    (hasTrackedInventory ||
      manageStock === true ||
      (product.variants?.length ?? 0) === 0) &&
    !hasDirectPurchasableVariant;
  const hasOutOfStockManagedParent =
    manageStock === true &&
    hasInventorySignal &&
    getEffectiveStock(product) === 0;

  return (
    (hasConfirmedUnavailableVariant || hasOutOfStockManagedParent) &&
    !hasDirectPurchasableVariant &&
    !hasDirectPurchasableOffer &&
    product.has_purchasable_condition_offer !== true &&
    product.has_purchasable_variant !== true &&
    (!product.has_condition_offers ||
      product.has_purchasable_condition_offer === false) &&
    (!product.has_variants || product.has_purchasable_variant === false)
  );
}

export function BlogRelatedProducts({
  basePath,
  currencySource,
  products,
}: BlogRelatedProductsProps) {
  return (
    <section aria-labelledby="related-products-heading" className="mt-10">
      <h2 id="related-products-heading" className="mb-4 text-2xl font-bold">
        Popular Products Mentioned
      </h2>
      <p className="mb-4 text-sm text-muted-foreground">
        Catalog-linked prices update automatically. Historical and other quoted
        prices remain as written. Open the product page to confirm the current
        price, selected variant and availability before buying.
      </p>
      <ul className="grid gap-3 md:grid-cols-2">
        {products.map((product) => {
          const href = getStorefrontProductHref(
            {
              id: product.id,
              name: product.name,
              slug: product.slug ?? undefined,
              category_slug: product.category_slug ?? undefined,
            },
            basePath
          );
          const formattedPrice = formatRelatedProductPrice(
            product,
            currencySource
          );
          const unavailable = isRelatedProductUnavailable(product);
          const imageUrl = extractPrimaryProductImageUrl(product.images);
          const conditionLabel = formatConditionLabel(product.condition);

          return (
            <li
              key={product.id}
              className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 transition-colors hover:border-primary/60"
            >
              {imageUrl ? (
                <Image
                  alt=""
                  aria-hidden="true"
                  src={imageUrl}
                  width={56}
                  height={56}
                  loading="lazy"
                  unoptimized
                  className="size-14 shrink-0 rounded-lg border border-border/50 bg-muted/30 object-cover"
                />
              ) : null}

              <div className="min-w-0 flex-1">
                <HoverPrefetchLink
                  href={href as Route}
                  className="block text-sm font-semibold text-foreground transition-colors hover:text-primary"
                >
                  <span className="flex items-center justify-between gap-3">
                    <span className="truncate">{product.name}</span>
                    {formattedPrice ? (
                      <span className="shrink-0 font-bold text-primary text-xs">
                        {formattedPrice}
                      </span>
                    ) : null}
                  </span>
                </HoverPrefetchLink>

                {conditionLabel || unavailable ? (
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {conditionLabel ? (
                      <span className="rounded bg-muted px-1.5 py-0.5 font-medium">
                        {conditionLabel}
                      </span>
                    ) : null}
                    {unavailable ? <span>Currently unavailable</span> : null}
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
