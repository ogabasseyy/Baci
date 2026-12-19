import { canonicalizeCommerceVariantAxis } from '@baci/shared/lib/commerce-variant-axis';
import { toGoogleListingCondition } from '@baci/shared/lib/product-condition';
import {
  resolveCatalogProductAvailability,
  resolveCatalogVariantAvailability,
} from '@baci/shared/lib/product-inventory';
import { businessHubMarket } from '@/lib/business-hub-market';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import { stripHtmlTags } from '@/lib/sanitize-core';
import { buildAgentProductUrl } from '@/lib/storefront-agent-urls';
import { getCurrencyFractionDigits } from '@/lib/storefront-currency-price';
import { canonicalizeVariantAxis } from '@/lib/storefront-specs/variant-attributes';
import type { ImageManifestMap } from '../google-merchant/feed-builder';
import type { OpenAIFeedVariant } from './feed-data';
import type { Merchant, Product } from './feed-types';
import { resolveLegacyFeedImages } from './legacy-feed-images';
import { variantStorageDescription } from './variant-storage-description';

// Only customer-facing options belong in the public feed, never arbitrary metadata.
const options = new Set([
  'color',
  'size',
  'storage',
  'ram',
  'memory',
  'material',
  'capacity',
  'model',
  'connectivity',
  'finish',
  'style',
  'pattern',
  'flavor',
  'length',
  'width',
  'weight',
  'network',
  'sim',
  'region',
  'edition',
  'features',
  'configuration',
  'sim_type',
  'processor',
  'platform',
  'screen_size',
  'graphics',
  'display_type',
  'gpu',
  'display',
  'os',
  'case_size',
  'warranty',
  'resolution',
  'condition_detail',
  'refresh_rate',
  'ram_type',
  'touchbar',
  'band',
  'keyboard',
  'series',
  'year',
  'form_factor',
  'inclusions',
  'device_count',
  'bundle',
  'compatibility',
  'display_resolution',
  'body',
  'chip_configuration',
  'wattage',
  'glass',
  'band_size',
  'wireless',
  'charging_case',
  'display_size',
  'case_material',
  'lock_status',
  'plug_type',
  'connector',
  'camera',
  'operating_system',
  'generation',
  'mdm_status',
  'package_status',
]);
function selections(variant: OpenAIFeedVariant) {
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(variant.attributes ?? {})) {
    const axis = canonicalizeVariantAxis(key);
    const name = canonicalizeCommerceVariantAxis(axis) ?? axis;
    if (
      options.has(name) &&
      (typeof value === 'string' || typeof value === 'number') &&
      String(value).trim()
    )
      values[name] = String(value).trim();
  }
  if (variant.condition?.trim()) values.condition = variant.condition.trim();
  return Object.fromEntries(
    Object.entries(values).sort(([a], [b]) => a.localeCompare(b))
  );
}
function publicUrl(value: string) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
  );
}

// A group needs common option names and a unique selection per item.
// For heterogeneous configurations, retain the actual labeled choices.
function normalizeGroup(
  rows: { variant_dict: Record<string, string> | undefined }[]
) {
  const selections = rows.map((row) => row.variant_dict ?? {});
  if (selections.some((s) => !Object.keys(s).length)) return false;
  const keys = Object.keys(selections[0] ?? {}).filter((key) =>
    selections.every((s) => s[key])
  );
  let choices = selections.map((s) =>
    Object.fromEntries(keys.map((key) => [key, s[key]]))
  );
  if (
    !keys.length ||
    new Set(choices.map((c) => JSON.stringify(c))).size !== rows.length
  ) {
    choices = selections.map((s) => ({
      configuration: Object.entries(s)
        .map(([key, value]) => `${key}: ${value}`)
        .join(', '),
    }));
  }
  if (new Set(choices.map((c) => JSON.stringify(c))).size !== rows.length)
    return false;
  rows.forEach((row, i) => {
    row.variant_dict = choices[i];
  });
  return true;
}

// https://developers.openai.com/commerce/specs/feed
export function generateBusinessHubFeed(
  products: Product[],
  merchant: Merchant,
  baseUrl: string,
  manifest: ImageManifestMap = {},
  { preview = false } = {}
) {
  const market = businessHubMarket(merchant);
  if (!market) return [];
  const currency = resolveMerchantCurrencyConfig(merchant).code;
  const digits = getCurrencyFractionDigits(currency);
  function money(value: number) {
    if (!Number.isFinite(value) || value <= 0 || value >= 1e21) return;
    const amount = value.toFixed(digits);
    if (Number(amount) === value) return `${amount} ${currency}`;
  }
  const lines: string[] = [];
  const seller_name = merchant.business_name.trim();
  if (!seller_name) return lines;
  for (const product of products) {
    const brand = product.brand?.trim();
    const title = product.name?.trim();
    const description = stripHtmlTags(product.description || '').trim();
    if (!brand || !title || !description || !product.id) continue;
    const url = buildAgentProductUrl({ baseUrl, product });
    if (!publicUrl(url) || new URL(url).origin !== new URL(baseUrl).origin)
      continue;
    const variants = product.variants?.length ? product.variants : [undefined];
    if (product.has_variants && !product.variants?.length) continue;
    const rows = variants.flatMap((variant) => {
      const id = variant ? variant.id : product.id;
      const amount = variant?.price_override ?? product.price;
      const price = money(amount);
      if (!id || !price || (variant && id === product.id)) return [];
      const images = resolveLegacyFeedImages(product, variant, manifest);
      if (!publicUrl(images.image_link)) return [];
      const regular =
        !variant &&
        product.compare_at_price &&
        product.compare_at_price > amount
          ? money(product.compare_at_price)
          : undefined;
      const { availability } = variant
        ? resolveCatalogVariantAvailability(product, variant, {
            missingVariantStockPolicy: 'zero',
          })
        : resolveCatalogProductAvailability(product);
      const link = new URL(url);
      const selection = variant ? selections(variant) : undefined;
      if (variant) link.searchParams.set('variantId', variant.id);
      return [
        {
          item_id: id,
          store_country: market.country,
          target_countries: [market.country],
          is_eligible_search: market.enabled && !preview,
          title: selection
            ? [title, ...Object.values(selection)].join(' - ')
            : title,
          description: variantStorageDescription(
            description,
            selection?.storage
          ),
          url: link.href,
          brand,
          seller_name,
          image_url: images.image_link,
          additional_image_urls:
            images.additional_image_links?.filter(publicUrl),
          availability,
          price: regular ?? price,
          sale_price: regular ? price : undefined,
          condition:
            toGoogleListingCondition(variant?.condition) ??
            toGoogleListingCondition(product.condition) ??
            undefined,
          group_id: variant ? product.id : undefined,
          listing_has_variations: variant ? true : undefined,
          variant_dict: selection,
        },
      ];
    });
    if (product.variants?.length && !normalizeGroup(rows)) continue;
    for (const row of rows) lines.push(JSON.stringify(row));
  }
  return lines;
}
