import {
  getImagePayloadUrl,
  normalizeCanonicalProductCondition,
} from '@baci/shared/lib';
import { resolveCatalogVariantAvailability } from '@baci/shared/lib/product-inventory';
import { z } from 'zod';
import { hasVariantInventory } from '@/ai/chat-catalog-inventory';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { isProductStockManaged } from '@/lib/chatwoot/product-card-is-stock-managed';
import { categories } from '@/lib/ekaette-shopping/catalogue-operands';
import { getNormalizedVariantAttribute } from '@/lib/product-schema-attribute';
import { resolvePublicProductOption } from '@/lib/resolve-public-product-option';
import { createPublicClient } from '@/lib/supabase/public';
import { catalogPhoneTitle } from './catalog-phone-title';
import { eligibleListing } from './eligible-listing';
import {
  canVerifyListing,
  catalogVariantChoices,
  type FastCatalogVariant,
  matchesCatalogConnectivity,
  offerWifiOnly,
} from './fast-catalog-eligibility';
import {
  hasAccessorySignal,
  resolveCatalogCategory,
} from './fast-catalog-language';
import { matchesPhoneFinish } from './matches-phone-finish';
import { parsePhoneOptions } from './ogabassey-phone-options';
import { readChatCatalogVariants } from './read-chat-catalog-variants';

type Constraints = Parameters<typeof eligibleListing>[0] & {
  checkStock?: boolean;
  variantId?: string;
  matchesAttributes?: (attributes: Record<string, string>) => boolean;
  wifiOnly?: boolean;
};

type Choice = ReturnType<typeof catalogVariantChoices>[number];

function revisesSelection(
  quoted: Choice,
  next: Choice,
  matches: (attrs: Record<string, string>, condition?: string | null) => boolean
) {
  if (matches(quoted.attributes, quoted.condition)) return false;
  if (
    quoted.condition !== next.condition &&
    matches(next.attributes, quoted.condition)
  )
    return false;
  const keys = new Set([
    ...Object.keys(quoted.attributes),
    ...Object.keys(next.attributes),
  ]);
  for (const key of keys) {
    const previous = quoted.attributes[key];
    if (previous === next.attributes[key]) continue;
    if (
      previous === undefined ||
      next.attributes[key] === undefined ||
      matches({ ...next.attributes, [key]: previous }, next.condition)
    )
      return false;
  }
  return true;
}

// Use the same catalogue family for eligibility and connectivity. Some
// merchants use more specific labels such as Gaming Laptops. A compatibility
// target on a case or charger does not make that accessory a device.
export function listingFamily(
  product: Pick<ChatProductResult, 'name' | 'category'>
) {
  if (!product.name) return;
  const category = product.category?.trim().toLowerCase() ?? '';
  const declared = resolveCatalogCategory(category, categories)?.slug;
  if (declared === 'earbuds') return declared;
  if (
    category.endsWith('accessories') ||
    hasAccessorySignal(category) ||
    hasAccessorySignal(product.name)
  )
    return resolveCatalogCategory(product.name, categories)?.slug === 'earbuds'
      ? 'earbuds'
      : 'accessories';
  return (
    declared ??
    resolveCatalogCategory(product.name, categories)?.slug ??
    (catalogPhoneTitle(product.name) ? 'phones' : undefined)
  );
}

// Never combine a parent's stock or price with a different option.
// Keep selection required on the card even when only one offer qualifies.
export function merchantOffer(
  product: ChatProductResult,
  variants: FastCatalogVariant[],
  constraints: Constraints
): ChatProductResult | undefined {
  if (!canVerifyListing(product)) return;
  const minimum = Math.max(1, product.minimum_order_quantity ?? 1);
  const checkConnectivity =
    constraints.wifiOnly !== undefined ||
    constraints.models?.length ||
    listingFamily(product) === 'phones';
  const connectivity = (attrs?: Record<string, unknown>, quoted?: Choice) =>
    !checkConnectivity ||
    matchesCatalogConnectivity(
      product,
      constraints.wifiOnly ??
        (quoted ? !!offerWifiOnly(product, quoted.attributes) : false),
      attrs
    );
  if (!hasVariantInventory(product)) {
    if (
      constraints.variantId ||
      !connectivity() ||
      constraints.matchesAttributes
    )
      return;
    if (
      !Number.isFinite(product.price) ||
      product.price <= 0 ||
      !eligibleListing(constraints)(product)
    )
      return;
    if (
      constraints.checkStock !== false &&
      isProductStockManaged({ ...product }) &&
      (product.stock ?? 0) < minimum
    )
      return;
    return product;
  }
  const { selection, ...rest } = constraints;
  const eligible = eligibleListing(rest);
  const choices = catalogVariantChoices(product, variants);
  const quoted = constraints.variantId
    ? choices.find((v) => v.id === constraints.variantId)
    : undefined;
  if (constraints.variantId && !quoted) return;
  const matches = (
    attrs: Record<string, string>,
    condition?: string | null
  ) => {
    if (!connectivity(attrs, quoted)) return false;
    if (constraints.matchesAttributes && !constraints.matchesAttributes(attrs))
      return false;
    if (
      selection?.colors.length &&
      !selection.colors.some((c) =>
        matchesPhoneFinish(
          getNormalizedVariantAttribute(attrs, ['color', 'colour']) ?? '',
          c
        )
      )
    )
      return false;
    if (selection?.storage.length) {
      const storage = parsePhoneOptions(
        getNormalizedVariantAttribute(attrs, ['storage', 'capacity']) ?? ''
      ).storage;
      if (storage.length !== 1 || !selection.storage.includes(storage[0]))
        return false;
    }
    if (
      selection?.conditions.length &&
      !selection.conditions.includes(
        normalizeCanonicalProductCondition(condition ?? product.condition)
      )
    )
      return false;
    return true;
  };

  let best: ChatProductResult | undefined;
  for (const variant of choices) {
    const option = resolvePublicProductOption(product, { variant });
    if (
      !option.purchasable ||
      !option.price ||
      (best && best.price <= option.price)
    )
      continue;
    const { manageStock, publicQuantity } = resolveCatalogVariantAvailability(
      product,
      variant,
      { nullManageStockPolicy: 'managed' }
    );
    if (manageStock && option.stockQuantity < minimum) continue;
    const attrs = variant.attributes;
    if (!matches(attrs, variant.condition)) continue;
    if (quoted && quoted.id !== variant.id) {
      // Substitution is safe only if each changed dimension is required
      // by this turn. Reverting any one of them to the quoted value must
      // break a requested constraint. Price or stock never imply an edit.
      if (!revisesSelection(quoted, variant, matches)) continue;
    }
    const candidate = {
      ...product,
      // The card presents this as a selected configuration. Parent media
      // can belong to an entirely different SKU.
      image_url:
        [variant.primary_image, ...(variant.images ?? [])]
          .map(getImagePayloadUrl)
          .find(Boolean) ?? null,
      variant_id: z.guid().safeParse(variant.id).data,
      has_variants: true,
      wifi_only: offerWifiOnly(product, attrs),
      price: option.price,
      stock: publicQuantity,
      manage_stock: manageStock,
      condition: variant.condition ?? product.condition,
    };
    if (eligible(candidate)) best = candidate;
  }
  return best;
}

// This is the last catalogue boundary for direct answers and every
// recovery tool. Hydrate only rows returned by a tenant-scoped read,
// then project the same eligible offers into model output and cards.
export async function resolveMerchantOffers(
  products: ChatProductResult[],
  constraints: (item: ChatProductResult) => Constraints,
  signal?: AbortSignal
) {
  const ids = products.filter(hasVariantInventory).map((item) => item.id);
  const variants = ids.length
    ? await readChatCatalogVariants(
        createPublicClient({
          clientInfo: 'baci-chat-catalog',
          ...(signal ? { signal } : {}),
        }),
        ids
      )
    : [];
  return products.flatMap((item) => {
    const offer = merchantOffer(item, variants, constraints(item));
    return offer ? [offer] : [];
  });
}
