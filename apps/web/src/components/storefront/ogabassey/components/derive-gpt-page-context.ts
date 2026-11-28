const CATEGORY_TOKEN_MAP: ReadonlyArray<
  readonly [ReadonlySet<string>, string]
> = [
  [
    new Set([
      'audio',
      'buds',
      'headphone',
      'headphones',
      'earphone',
      'earphones',
      'earbud',
      'earbuds',
      'airpod',
      'airpods',
      'speaker',
      'speakers',
      'soundbar',
      'microphone',
      'microphones',
    ]),
    'audio',
  ],
  [
    new Set(['laptop', 'laptops', 'macbook', 'macbooks', 'notebook', 'notebooks']),
    'laptops',
  ],
  [new Set(['tablet', 'tablets', 'ipad', 'ipads']), 'tablets'],
  [
    new Set(['smartwatch', 'smartwatches', 'watch', 'watches']),
    'smartwatches',
  ],
  [
    new Set([
      'gaming',
      'console',
      'consoles',
      'playstation',
      'ps5',
      'ps4',
      'xbox',
      'nintendo',
    ]),
    'gaming',
  ],
  [
    new Set([
      'accessory',
      'accessories',
      'charger',
      'chargers',
      'cable',
      'cables',
      'powerbank',
      'powerbanks',
    ]),
    'accessories',
  ],
  [
    new Set(['smartphone', 'smartphones', 'phone', 'phones', 'iphone', 'iphones']),
    'smartphones',
  ],
];

const BRAND_TOKEN_MAP: ReadonlyArray<readonly [ReadonlySet<string>, string]> = [
  [
    new Set([
      'apple',
      'iphone',
      'iphones',
      'ipad',
      'ipads',
      'macbook',
      'macbooks',
      'airpod',
      'airpods',
      'imac',
    ]),
    'apple',
  ],
  [new Set(['samsung', 'galaxy']), 'samsung'],
  [new Set(['sony', 'playstation', 'ps5', 'ps4']), 'sony'],
  [new Set(['xiaomi', 'redmi', 'poco']), 'xiaomi'],
  [new Set(['pixel']), 'google'],
  [new Set(['tecno']), 'tecno'],
  [new Set(['infinix']), 'infinix'],
  [new Set(['hp']), 'hp'],
  [new Set(['dell']), 'dell'],
  [new Set(['lenovo']), 'lenovo'],
  [new Set(['asus']), 'asus'],
];

const COMMERCE_FIRST_SEGMENTS = new Set([
  'account',
  'cart',
  'checkout',
  'delete-account',
  'gift-cards',
  'member-status',
  'my-account',
  'order-success',
  'receipts',
  'track-order',
  'unlock-orders',
  'wallet',
  'wishlist',
]);

const INFO_FIRST_SEGMENTS = new Set([
  'about',
  'contact',
  'faq',
  'pages',
  'privacy',
  'privacy-policy',
  'returns',
  'reviews',
  'shipping',
  'terms',
  'terms-and-conditions',
  'terms-of-service',
  'warranty',
]);

const NON_CATEGORY_TWO_SEGMENT_ROOTS = new Set([
  'collections',
  'compare',
  'search',
  'black-friday',
]);

const NON_PHONE_COMPANION_TOKENS = new Set([
  'book',
  'buds',
  'pad',
  'ring',
  'tab',
  'watch',
]);

const SMARTPHONE_MODEL_TOKENS = new Set([
  'iphone',
  'iphones',
  'pixel',
  'redmi',
  'poco',
  'tecno',
  'infinix',
]);

// Official IAB Tech Lab Content Taxonomy 2.2 IDs:
// 596 = Technology & Computing, 632 = Consumer Electronics, 637 = Smartphones.
const BASE_TECH_TAXONOMY_IDS = ['596', '632'] as const;
const SMARTPHONE_TAXONOMY_IDS = ['596', '632', '637'] as const;

function stripStoreSlugPrefix(pathname: string): string {
  const withoutPrefix = pathname.replace(/^\/ogabassey(?=\/|$)/i, '');
  return withoutPrefix || '/';
}

function matchTokens(
  tokens: string[],
  entries: ReadonlyArray<readonly [ReadonlySet<string>, string]>
): string | null {
  for (const [tokenSet, label] of entries) {
    if (tokens.some((token) => tokenSet.has(token))) {
      return label;
    }
  }

  return null;
}

function resolvePageType(segments: string[]): string {
  const [first, second] = segments;
  if (!first) return 'home';
  if (first === 'blog' || (first === 'pages' && second === 'blog')) {
    return 'blog';
  }
  if (first === 'imei-check') return 'imei_checker';
  if (first === 'swap') return 'swap';
  if (first === 'repairs' || first === 'repair') return 'repairs';
  if (first === 'quiz') return 'quiz';
  if (COMMERCE_FIRST_SEGMENTS.has(first)) return 'commerce';
  if (INFO_FIRST_SEGMENTS.has(first)) return 'info';

  // Explicit `(catalog)/(pdp)` routes: `/product/[slug]` and `/products/[slug]`.
  if (
    segments.length === 2 &&
    (first === 'product' || first === 'products')
  ) {
    return 'pdp';
  }

  // Top-level catalog/search/comparison hubs.
  if (first === 'products' || first === 'search' || first === 'compare') {
    return 'catalog';
  }

  // `/[category]/[productSlug]` is a 2-segment PDP unless it is `/collections/[handle]`
  // or `/[category]/compare`; 3+ segment routes (`/[category]/brands/[brand]`,
  // `/[category]/best-under/[band]`, `/[category]/graphics/[gpu]`) are listings.
  if (
    segments.length === 2 &&
    !NON_CATEGORY_TWO_SEGMENT_ROOTS.has(first) &&
    second !== 'compare'
  ) {
    return 'pdp';
  }

  return 'category';
}

function hasUnambiguousSmartphoneToken(tokens: string[]): boolean {
  if (tokens.some((token) => NON_PHONE_COMPANION_TOKENS.has(token))) {
    return false;
  }

  return (
    tokens.includes('galaxy') ||
    tokens.some((token) => SMARTPHONE_MODEL_TOKENS.has(token))
  );
}

export function deriveGptPageContext(pathname?: string | null): {
  iabContentIds: string[];
  targeting: Record<string, string | null>;
} {
  const rawPath = pathname?.trim() || '/';
  const routePath = stripStoreSlugPrefix(rawPath).toLowerCase();
  const segments = routePath.split('/').filter(Boolean);
  const firstSegmentTokens = segments[0] ? segments[0].split(/-+/).filter(Boolean) : [];
  const tokens = routePath.split(/[/-]+/).filter(Boolean);
  const pageType = resolvePageType(segments);
  const category =
    matchTokens(firstSegmentTokens, CATEGORY_TOKEN_MAP) ??
    matchTokens(tokens, CATEGORY_TOKEN_MAP);
  const brand = matchTokens(tokens, BRAND_TOKEN_MAP);

  const isSmartphoneContext =
    category === 'smartphones' ||
    (category === null &&
      (pageType === 'imei_checker' || hasUnambiguousSmartphoneToken(tokens)));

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
