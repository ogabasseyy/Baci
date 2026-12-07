import { createStorefrontReadDeadline } from '@/lib/create-storefront-read-deadline';
import { PRODUCT_KEY_SPEC_COLUMNS } from '@/lib/product-key-spec-columns';
import { getEffectiveProductStock } from '@/lib/product-stock';
import { authorityHubEligibility } from '@/lib/storefront-category/authority-hub-eligibility';
import { isExpectedBrandAuthorityInventoryRejection } from '@/lib/storefront-category/brand-authority-inventory-rejection';
import { brandAuthorityTaxonomy } from '@/lib/storefront-category/brand-authority-taxonomy';
import {
  getCachedBrandAuthorityInventory,
  OPTIONAL_AUTHORITY_INVENTORY_MAX_PRODUCTS,
} from '@/lib/storefront-category/get-cached-brand-authority-inventory';
import type { EligibleHubProductInput } from '@/lib/storefront-content/eligible-hub-destinations';
import { isStorefrontPdpSemanticTimeout } from './is-storefront-pdp-semantic-timeout';
import { createStorefrontPdpSemanticReadCooldown } from './storefront-pdp-semantic-read-cooldown-store';

export interface LoadPdpBrandHubEligibilityInventorySafelyInput {
  merchantId: string;
  categorySlug: string;
  productBrand: string | null | undefined;
  timeoutMs?: number;
}

export const PDP_BRAND_HUB_ELIGIBILITY_BELOW_FOLD_TIMEOUT_MS = 1_000;
export const pdpBrandHubReadCooldown =
  createStorefrontPdpSemanticReadCooldown();

// The PDP projection strips nulls on the wire. Ranking compares even explicit
// nulls, so restore the selected columns for existing spec records only.
const emptySpecs = Object.fromEntries(
  PRODUCT_KEY_SPEC_COLUMNS.split(',').map((column) => [column.trim(), null])
);

/** Reuse the destination's shared cache entry; race the short PDP deadline outside `'use cache'`. */
export async function loadPdpBrandHubEligibilityInventorySafely(
  input: LoadPdpBrandHubEligibilityInventorySafelyInput
): Promise<EligibleHubProductInput[]> {
  const rawBrand = input.productBrand?.trim() ?? '';
  if (!rawBrand) return [];

  let scope: string | null = null;
  let deadline: ReturnType<typeof createStorefrontReadDeadline> | null = null;

  try {
    const entry = brandAuthorityTaxonomy
      .getEntries(input.categorySlug)
      .find((candidate) =>
        brandAuthorityTaxonomy.matchesBrand(candidate, rawBrand)
      );
    if (!entry) return [];

    scope = `${input.merchantId.trim()}:${input.categorySlug.trim().toLowerCase()}:${entry.brandKey}`;
    if (pdpBrandHubReadCooldown.isCoolingDown(scope)) {
      return [];
    }

    const effectiveTimeoutMs =
      input.timeoutMs ?? PDP_BRAND_HUB_ELIGIBILITY_BELOW_FOLD_TIMEOUT_MS;
    if (!Number.isFinite(effectiveTimeoutMs) || effectiveTimeoutMs <= 0) {
      return [];
    }

    const activeScope = scope;
    const inventoryPromise = getCachedBrandAuthorityInventory(
      input.merchantId,
      input.categorySlug,
      entry,
      { maxProducts: OPTIONAL_AUTHORITY_INVENTORY_MAX_PRODUCTS }
    );
    // Clear the cooldown if a slow cold read finishes warming `'use cache'`
    // after the outer PDP deadline returns `[]`, and prevent unhandled rejections.
    inventoryPromise.then(
      () => {
        pdpBrandHubReadCooldown.clear(activeScope);
      },
      () => {
        // Prevent unhandled rejections if the outer PDP deadline settles first.
      }
    );

    deadline = createStorefrontReadDeadline(effectiveTimeoutMs);
    const inventory = await Promise.race([inventoryPromise, deadline.promise]);
    pdpBrandHubReadCooldown.clear(activeScope);

    const eligibility =
      authorityHubEligibility.resolveAvailableBrandAuthorityEligibility(
        inventory.products,
        entry
      );
    if (!eligibility.eligible) return [];
    return eligibility.products.map((product) => ({
      slug: product.slug,
      name: product.name,
      brand: product.brand,
      condition:
        typeof product.condition === 'string' ? product.condition : null,
      price: product.price,
      availability:
        product.availability === 'InStock' ||
        product.availability === 'OutOfStock'
          ? product.availability
          : null,
      stock: typeof product.stock === 'number' ? product.stock : null,
      stock_quantity: getEffectiveProductStock(product),
      manage_stock: product.manage_stock ?? null,
      is_parent: product.is_parent ?? null,
      parent_product_id: product.parent_product_id ?? null,
      category_slug: input.categorySlug,
      product_key_specs:
        product.product_key_specs &&
        typeof product.product_key_specs === 'object' &&
        !Array.isArray(product.product_key_specs)
          ? { ...emptySpecs, ...product.product_key_specs }
          : null,
    }));
  } catch (error) {
    if (isExpectedBrandAuthorityInventoryRejection(error)) {
      return [];
    }
    if (scope) {
      pdpBrandHubReadCooldown.markFailure(scope);
    }
    if (!isStorefrontPdpSemanticTimeout(error)) {
      console.warn('Failed to load PDP brand hub eligibility inventory', {
        merchantId: input.merchantId,
        categorySlug: input.categorySlug,
        productBrand: rawBrand,
        error,
      });
    }
    return [];
  } finally {
    deadline?.cleanup();
  }
}
