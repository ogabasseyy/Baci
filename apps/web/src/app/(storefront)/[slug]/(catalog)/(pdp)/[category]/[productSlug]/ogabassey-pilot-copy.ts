import { resolveCatalogVariantAvailability } from '@baci/shared/lib';
import { filterDefaultAdvertisedVariants } from '@/lib/default-advertised-variants';
import type { ProductPriceRange } from '@/lib/get-product-price-range';
import type { ProductVariant } from '@/lib/products';
import type { LcpRouteProduct } from './category-product-lcp-projection';
import { formatOgabasseySerpStartingPrice } from './ogabassey-pdp-serp-price-copy';

// Freeze the pilot cohort independently of rank, inventory and changes to other merchants.
const models = new Map([
  ['infinix-smart-20', 'Infinix Smart 20'],
  ['iphone-13', 'iPhone 13'],
  ['tecno-spark-50', 'Tecno Spark 50'],
  ['samsung-galaxy-s21-ultra', 'Samsung Galaxy S21 Ultra'],
  ['samsung-galaxy-a07', 'Samsung Galaxy A07'],
  ['infinix-hot-70-pro', 'Infinix Hot 70 Pro'],
  ['iphone-14', 'iPhone 14'],
  ['iphone-x', 'iPhone X'],
  ['iphone-7', 'iPhone 7'],
  ['iphone-xr', 'iPhone XR'],
  ['iphone-se-2nd-gen', 'iPhone SE (2nd Gen)'],
  ['samsung-galaxy-s21', 'Samsung Galaxy S21'],
  ['samsung-galaxy-s20-ultra-12gb-128gb', 'Samsung Galaxy S20 Ultra'],
  ['iphone-15-pro-max', 'iPhone 15 Pro Max'],
  ['google-pixel-6-pro', 'Google Pixel 6 Pro'],
  ['google-pixel-9-pro', 'Google Pixel 9 Pro'],
  ['iphone-14-pro-max', 'iPhone 14 Pro Max'],
  ['iphone-8-plus', 'iPhone 8 Plus'],
  ['iphone-11-pro-max', 'iPhone 11 Pro Max'],
  ['used-ps4-console-slim-general', 'PS4 Console - Slim'],
]);

function modelName(product: LcpRouteProduct) {
  const slug = product.slug;
  if (!slug || models.get(slug) !== product.name) return null;
  if (slug === 'used-ps4-console-slim-general') return 'PS4 Slim';
  if (slug === 'iphone-se-2nd-gen') return 'iPhone SE 2020 (2nd Gen)';
  const network = product.meta_title?.match(/\b[45]G\b/i)?.[0].toUpperCase();
  return network ? `${product.name} ${network}` : product.name;
}

function choice(v: ProductVariant) {
  const { storage, ram, sim_type: sim } = v.attributes ?? {};
  if (
    !v.condition ||
    typeof storage !== 'string' ||
    (ram !== undefined && typeof ram !== 'string') ||
    (sim !== undefined && typeof sim !== 'string') ||
    !/^\d{1,4}(GB|TB)$/.test(storage ?? '') ||
    (ram && !/^\d{1,3}GB$/.test(ram)) ||
    (sim && !['eSIM Only', 'Physical + eSIM'].includes(sim))
  )
    return null;
  const condition = {
    used: 'Used',
    open_box: 'Open box',
    new: 'New',
    refurbished: 'Refurbished',
  }[v.condition];
  if (!condition) return null;
  const label = [condition, storage, ram && `${ram} RAM`, sim]
    .filter(Boolean)
    .join(' ');
  return { label, storage, condition, sim, ram };
}
function amount(price: number) {
  return formatOgabasseySerpStartingPrice(price, false, 'NGN').label;
}

function getChoices(product: LcpRouteProduct) {
  const choices = [];
  for (const v of filterDefaultAdvertisedVariants(
    product.variants ?? [],
    product
  )) {
    if (
      !resolveCatalogVariantAvailability(product, v, {
        missingVariantStockPolicy: 'inherit_parent',
        nullManageStockPolicy: 'managed',
      }).isPurchasable
    )
      continue;
    const price = v.price_override ?? product.price;
    const info = choice(v);
    if (
      !info ||
      typeof price !== 'number' ||
      !Number.isFinite(price) ||
      price <= 0
    )
      return [];
    choices.push({ ...info, price });
  }
  return choices.sort(
    (a, b) => a.price - b.price || a.label.localeCompare(b.label)
  );
}

export function ogabasseyPilotCopy(
  product: LcpRouteProduct,
  range: ProductPriceRange
) {
  const name = modelName(product);
  if (
    !name ||
    product.status !== 'active' ||
    !Number.isFinite(range.min) ||
    !Number.isFinite(range.max) ||
    range.min < 1 ||
    range.max < range.min ||
    range.hasRange !== (range.min !== range.max) ||
    product.offers?.length
  )
    return null;
  const price = amount(range.min);
  if (name === 'PS4 Slim') {
    if (
      product.condition !== 'used' ||
      range.hasRange ||
      !product.variants?.length ||
      product.variants.some(
        (v) => v.condition !== 'used' || v.attributes?.platform !== 'PS4'
      )
    )
      return null;
    return {
      title: `Used PS4 Slim Price in Nigeria – ${price}`,
      description: `Shop the used Sony PlayStation 4 Slim for ${price} at Ogabassey. Check storage and which controllers and cables come with the console.`,
    };
  }
  if (!product.has_variants) return null;
  const offers = getChoices(product);
  const first = offers[0];
  if (!first || first.price !== range.min || offers.at(-1)?.price !== range.max)
    return null;
  const sameSize = offers.filter((x) => x.storage === first.storage);
  const second =
    (first.sim &&
      sameSize.find(
        (x) => x.sim && x.sim !== first.sim && x.condition === first.condition
      )) ||
    sameSize.find(
      (x) => x.condition !== first.condition && x.sim === first.sim
    ) ||
    offers.find((x) => x.label !== first.label);
  const qualifier = [
    first.condition === 'New' ? '' : first.condition,
    first.sim === 'eSIM Only' ? first.sim : '',
  ]
    .filter(Boolean)
    .join(' ');
  const suffix = (range.hasRange ? 'From ' : '') + price;
  const model = [qualifier, name].filter(Boolean).join(' ');
  const chosen = ['Price in Nigeria', 'in Nigeria', '']
    .map((context) => [model, context, `– ${suffix}`].filter(Boolean).join(' '))
    .find((t) => t.length <= 60);
  if (!chosen) return null;
  function offerText(entry: typeof first) {
    const varies = offers.some(
      (x) => x.label === entry.label && x.price !== entry.price
    );
    return entry.label + (varies ? ' from ' : ' at ') + amount(entry.price);
  }

  const sameRam =
    first.condition === 'New' &&
    second?.condition === 'New' &&
    !first.sim &&
    !second.sim &&
    first.ram === second.ram;
  const sharedRam = first.ram;
  if (
    second &&
    sameRam &&
    sharedRam &&
    offers.every(
      (x) =>
        x.price === (x.label === first.label ? first.price : second.price) &&
        [first.label, second.label].includes(x.label)
    )
  ) {
    const description = `Buy the ${name} with ${sharedRam} RAM in Nigeria. Choose ${first.storage} for ${price} or ${second.storage} for ${amount(second.price)} at Ogabassey.`;
    if (description.length <= 160) return { title: chosen, description };
  }
  const lead = `${name} prices in Nigeria. ${offerText(first)}`;
  const comparison = second
    ? `${lead} or ${offerText(second)}.`
    : `${name} in Nigeria. ${offerText(first)}.`;
  const finish = second
    ? ' Compare options at Ogabassey.'
    : ' Order online from Ogabassey.';
  if (comparison.length > 160) return null;
  return {
    title: chosen,
    description:
      comparison.length + finish.length <= 160
        ? comparison + finish
        : comparison,
  };
}
