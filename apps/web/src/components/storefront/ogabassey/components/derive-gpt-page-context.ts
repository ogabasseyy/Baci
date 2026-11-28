const CATEGORY_KEYWORDS: ReadonlyArray<readonly [string, string]> = [
  ['smartphone', 'smartphones'],
  ['phone', 'smartphones'],
  ['laptop', 'laptops'],
  ['macbook', 'laptops'],
  ['tablet', 'tablets'],
  ['ipad', 'tablets'],
  ['gaming', 'gaming'],
  ['console', 'gaming'],
  ['playstation', 'gaming'],
  ['watch', 'smartwatches'],
  ['audio', 'audio'],
  ['airpod', 'audio'],
  ['accessor', 'accessories'],
];

const BRAND_KEYWORDS: ReadonlyArray<readonly [string, string]> = [
  ['iphone', 'apple'],
  ['ipad', 'apple'],
  ['macbook', 'apple'],
  ['airpod', 'apple'],
  ['apple', 'apple'],
  ['samsung', 'samsung'],
  ['galaxy', 'samsung'],
  ['playstation', 'sony'],
  ['ps5', 'sony'],
  ['ps4', 'sony'],
  ['sony', 'sony'],
  ['xiaomi', 'xiaomi'],
  ['redmi', 'xiaomi'],
  ['pixel', 'google'],
  ['tecno', 'tecno'],
  ['infinix', 'infinix'],
  ['hp-', 'hp'],
  ['dell', 'dell'],
];

// Official IAB Tech Lab Content Taxonomy 2.2 IDs:
// 596 = Technology & Computing, 632 = Consumer Electronics, 637 = Smartphones.
const BASE_TECH_TAXONOMY_IDS = ['596', '632'] as const;
const SMARTPHONE_TAXONOMY_IDS = ['596', '632', '637'] as const;

function stripStoreSlugPrefix(pathname: string): string {
  const withoutPrefix = pathname.replace(/^\/ogabassey(?=\/|$)/i, '');
  return withoutPrefix || '/';
}

function matchKeyword(
  haystack: string,
  entries: ReadonlyArray<readonly [string, string]>
): string | null {
  for (const [needle, label] of entries) {
    if (haystack.includes(needle)) {
      return label;
    }
  }

  return null;
}

function resolvePageType(segments: string[]): string {
  const first = segments[0];
  if (!first) return 'home';
  if (first === 'blog') return 'blog';
  if (first === 'imei-check') return 'imei_checker';
  if (first === 'swap') return 'swap';
  if (first === 'repairs' || first === 'repair') return 'repairs';
  if (first === 'quiz') return 'quiz';
  if (first === 'products' || first === 'search') return 'catalog';
  if (first === 'cart' || first === 'checkout' || first === 'account') {
    return 'commerce';
  }
  return segments.length >= 2 ? 'pdp' : 'category';
}

export function deriveGptPageContext(pathname?: string | null): {
  iabContentIds: string[];
  targeting: Record<string, string | null>;
} {
  const rawPath = pathname?.trim() || '/';
  const routePath = stripStoreSlugPrefix(rawPath).toLowerCase();
  const segments = routePath.split('/').filter(Boolean);
  const pageType = resolvePageType(segments);
  const category = matchKeyword(routePath, CATEGORY_KEYWORDS);
  const brand = matchKeyword(routePath, BRAND_KEYWORDS);

  const isSmartphoneContext =
    category === 'smartphones' ||
    brand === 'apple' ||
    brand === 'samsung' ||
    pageType === 'imei_checker' ||
    pageType === 'swap';

  return {
    iabContentIds: isSmartphoneContext
      ? [...SMARTPHONE_TAXONOMY_IDS]
      : [...BASE_TECH_TAXONOMY_IDS],
    targeting: {
      brand,
      category,
      page_type: pageType,
      path: rawPath,
    },
  };
}
