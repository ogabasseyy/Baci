import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import type { ImageManifestMap } from '../google-merchant/feed-builder';
import type { OpenAIFeedVariant } from './feed-data';
import type { Merchant, Product } from './feed-types';
import {
  buildSimpleFeedItem,
  buildVariantFeedItem,
} from './legacy-feed-generator';

// Only public selection axes. Never publish free-form supplier notes or internal metadata.
const axes = new Set(
  'color size storage ram processor sim_type platform screen_size graphics gpu display_type connectivity model case_size edition configuration warranty band region keyboard display resolution refresh_rate condition_detail package_status form_factor bundle year case_material band_size chip_configuration glass charging_case wattage device_count operating_system plug_type connector compatibility generation touchbar series features'.split(
    ' '
  )
);

function options(variant: OpenAIFeedVariant, condition: string) {
  const entries = Object.entries(variant.attributes ?? {})
    .map(
      ([key, value]) => [key.toLowerCase(), String(value ?? '').trim()] as const
    )
    .filter(([key, value]) => axes.has(key) && value)
    .sort(([a], [b]) => a.localeCompare(b));
  return { ...Object.fromEntries(entries), condition };
}

function validUrl(value: string) {
  return URL.canParse(value) && new URL(value).protocol === 'https:';
}

function selections(product: Product) {
  const variants = product.variants ?? [];
  if (!variants.length) return [{ variant: undefined, dict: undefined }];
  const choices = variants.map((variant) =>
    options(variant, variant.condition || product.condition || 'new')
  );
  const keys = Object.keys(choices[0]).join(',');
  const mixed = choices.some(
    (choice) => Object.keys(choice).join(',') !== keys
  );
  // Some condition offers describe different axes. Give the group a consistent
  // configuration selector based on the actual published choices.
  return variants.map((variant, i) => {
    const choice = choices[i];
    const dict = mixed
      ? {
          configuration: Object.entries(choice)
            .map(([key, value]) => `${key} ${value}`)
            .join(', '),
        }
      : choice;
    return { variant, dict };
  });
}

// OpenAI stable product discovery upload, for the Nigeria integration only.
export function generateStableFeed(
  products: Product[],
  merchant: Merchant,
  baseUrl: string,
  imageManifest: ImageManifestMap
) {
  const currency = resolveMerchantCurrencyConfig(merchant).code;
  if (currency !== 'NGN' || !merchant.business_name.trim())
    throw new Error('Invalid Nigeria discovery feed settings');
  const lines: string[] = [];
  const ids = new Set<string>();
  for (const product of products) {
    const brand = product.brand?.trim();
    if (!brand || !product.name?.trim()) continue;
    const args = {
      product,
      merchant,
      baseUrl,
      merchantUrl: baseUrl,
      currency,
      imageManifest,
    };
    const combinations = new Set<string>();
    for (const { variant, dict } of selections(product)) {
      const item = variant
        ? buildVariantFeedItem({ ...args, variant })
        : buildSimpleFeedItem(args);
      const id = variant ? variant.id : product.id;
      if (
        !id ||
        !item?.description.trim() ||
        !validUrl(item.image_link) ||
        !validUrl(item.link) ||
        Number.parseFloat(item.price) <= 0
      )
        continue;
      const url = new URL(item.link);
      if (url.origin !== new URL(baseUrl).origin) continue;
      if (variant) {
        if (id === product.id || !product.id) continue;
        const key = JSON.stringify(dict).toLowerCase();
        if (combinations.has(key)) continue;
        combinations.add(key);
        url.searchParams.set('variantId', id);
      }
      if (ids.has(id)) throw new Error('Duplicate discovery item ID');
      ids.add(id);
      const title = dict
        ? [product.name, ...Object.values(dict)].join(' - ')
        : product.name;
      lines.push(
        JSON.stringify({
          item_id: id,
          title: title.slice(0, 150).trim(),
          description: item.description,
          url: url.href,
          brand,
          seller_name: merchant.business_name,
          image_url: item.image_link,
          price: item.price,
          sale_price: item.sale_price,
          availability:
            item.availability === 'preorder' ? 'pre_order' : item.availability,
          condition: item.condition,
          store_country: 'NG',
          target_countries: ['NG'],
          is_eligible_search: true,
          is_eligible_checkout: false,
          is_ads_eligible: false,
          ...(variant
            ? {
                group_id: product.id,
                listing_has_variations: true,
                variant_dict: dict,
              }
            : {}),
        })
      );
    }
  }
  return lines;
}
