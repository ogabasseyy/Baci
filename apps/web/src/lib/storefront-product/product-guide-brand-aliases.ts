import { CONTENT_CLUSTER_SUPPORT } from '@/config/storefront-content-clusters';
import type { SupportedClusterCategory } from '@/lib/storefront-content/content-cluster-types';

type BrandAliasMap = Record<string, readonly string[]>;

const LAPTOP_SUPPLEMENTARY_BRANDS: BrandAliasMap = {
  hp: ['probook', 'envy', 'spectre', 'victus'],
  dell: ['vostro', 'precision'],
  lenovo: ['ideapad', 'yoga', 'loq'],
  asus: ['zenbook', 'vivobook', 'zephyrus', 'strix'],
  acer: ['aspire', 'swift'],
  microsoft: ['microsoft', 'surface'],
  samsung: ['samsung', 'galaxy book'],
  lg: ['lg', 'lg gram'],
  huawei: ['huawei', 'matebook'],
  infinix: ['infinix', 'inbook'],
  tecno: ['tecno', 'megabook'],
};

const GAMING_CONSOLE_SUPPLEMENTARY_BRANDS: BrandAliasMap = {
  playstation: ['dualsense', 'dualshock'],
  steam: ['steam deck', 'valve'],
  lenovo: ['lenovo', 'legion go'],
  msi: ['msi', 'msi claw'],
};

const AUDIO_SUPPLEMENTARY_BRANDS: BrandAliasMap = {
  apple: ['beats'],
  sony: ['sony'],
  'harman-kardon': ['harman', 'kardon'],
  xiaomi: ['xiaomi', 'redmi', 'redmi buds', 'poco'],
  bose: ['bose'],
  anker: ['anker', 'soundcore'],
  oraimo: ['oraimo'],
  huawei: ['huawei', 'freebuds'],
  tecno: ['tecno'],
  infinix: ['infinix'],
  itel: ['itel'],
};

const WEARABLE_SUPPLEMENTARY_BRANDS: BrandAliasMap = {
  apple: ['apple watch'],
  samsung: ['galaxy watch', 'galaxy fit', 'galaxy ring'],
  google: ['pixel', 'pixel watch', 'fitbit'],
  xiaomi: ['xiaomi', 'redmi', 'redmi watch', 'mi band'],
  garmin: ['garmin'],
  huawei: ['huawei', 'watch gt', 'watch fit'],
  oraimo: ['oraimo'],
  amazfit: ['amazfit'],
};

const SUPPLEMENTARY_PRODUCT_GUIDE_BRAND_ALIASES: Partial<
  Record<SupportedClusterCategory, BrandAliasMap>
> = {
  laptops: LAPTOP_SUPPLEMENTARY_BRANDS,
  'gaming-laptops': LAPTOP_SUPPLEMENTARY_BRANDS,
  tablets: {
    apple: ['ipados'],
    samsung: ['galaxy'],
    google: ['google', 'pixel', 'pixel tablet'],
    xiaomi: ['redmi', 'poco', 'poco pad'],
    microsoft: ['microsoft', 'surface'],
    amazon: ['amazon', 'fire hd', 'fire max', 'fire tablet'],
    huawei: ['huawei', 'matepad'],
    hp: ['hp'],
    dell: ['dell'],
  },
  'childrens-tablets': {
    apple: ['apple', 'ipad'],
    google: ['google', 'pixel'],
    samsung: ['galaxy', 'galaxy tab'],
    xiaomi: ['xiaomi', 'redmi', 'poco'],
    tecno: ['tecno'],
    infinix: ['infinix'],
    itel: ['itel'],
  },
  desktops: {
    lenovo: ['thinkcentre'],
    apple: ['mac studio', 'mac pro'],
    asus: ['asus', 'rog'],
    acer: ['acer'],
    msi: ['msi'],
    microsoft: ['microsoft', 'surface'],
  },
  gaming: GAMING_CONSOLE_SUPPLEMENTARY_BRANDS,
  'playstation-5': GAMING_CONSOLE_SUPPLEMENTARY_BRANDS,
  'playstation-4': GAMING_CONSOLE_SUPPLEMENTARY_BRANDS,
  'nintendo-switch': GAMING_CONSOLE_SUPPLEMENTARY_BRANDS,
  'nintendo-switch-2': GAMING_CONSOLE_SUPPLEMENTARY_BRANDS,
  'portable-gaming': GAMING_CONSOLE_SUPPLEMENTARY_BRANDS,
  xbox: GAMING_CONSOLE_SUPPLEMENTARY_BRANDS,
  'gaming-accessories': {
    playstation: ['dualsense', 'dualshock'],
    asus: ['asus', 'rog'],
    razer: ['razer'],
    logitech: ['logitech'],
  },
  'gift-cards': {
    steam: ['valve'],
    playstation: ['ps5', 'ps4', 'sony'],
    xbox: ['microsoft'],
    nintendo: ['nintendo', 'switch', 'eshop'],
    google: ['google'],
  },
  audio: AUDIO_SUPPLEMENTARY_BRANDS,
  earbuds: AUDIO_SUPPLEMENTARY_BRANDS,
  smartwatches: WEARABLE_SUPPLEMENTARY_BRANDS,
  wearables: WEARABLE_SUPPLEMENTARY_BRANDS,
  monitors: {
    hp: ['omen'],
    dell: ['alienware'],
    lenovo: ['lenovo', 'legion'],
    asus: ['asus', 'rog', 'tuf'],
    acer: ['acer', 'predator', 'nitro'],
    apple: ['apple', 'studio display'],
  },
  accessories: {
    apple: ['magsafe', 'airtag'],
    samsung: ['galaxy'],
    google: ['google', 'pixel'],
    xiaomi: ['poco'],
    sony: ['sony', 'playstation'],
    microsoft: ['microsoft', 'xbox', 'surface'],
    nintendo: ['nintendo', 'switch'],
    dell: ['dell'],
    lenovo: ['lenovo'],
    anker: ['anker'],
    oraimo: ['oraimo'],
    tecno: ['tecno'],
    infinix: ['infinix'],
    itel: ['itel'],
  },
};

function isSupportedClusterCategory(
  categorySlug: string
): categorySlug is SupportedClusterCategory {
  return Object.hasOwn(CONTENT_CLUSTER_SUPPORT, categorySlug);
}

/**
 * Merges the pinned cluster `brandTokens` with PDP-only supplementary brand and
 * sub-brand line aliases so cross-brand PDP guide filtering isolates rival
 * brands without mutating `CONTENT_CLUSTER_SUPPORT` (which `getProductModelIdentifiers`
 * strips from model phrases).
 */
export function getProductGuideBrandAliases(
  categorySlug: string
): BrandAliasMap {
  if (!isSupportedClusterCategory(categorySlug)) {
    return {};
  }

  const base = CONTENT_CLUSTER_SUPPORT[categorySlug]?.brandTokens ?? {};
  const extra = SUPPLEMENTARY_PRODUCT_GUIDE_BRAND_ALIASES[categorySlug];
  if (!extra) {
    return base;
  }

  const merged: Record<string, readonly string[]> = { ...base };
  for (const [brand, aliases] of Object.entries(extra)) {
    const existing = merged[brand] ?? [];
    merged[brand] = Array.from(new Set([...existing, ...aliases]));
  }
  return merged;
}
