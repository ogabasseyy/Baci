export const ROW4_COMMERCE_SEGMENTS = new Set([
  'checkout',
  'order-success',
  'track-order',
  'gift-cards',
  'wallet',
  'wishlist',
  'account',
  'my-account',
  'delete-account',
  'receipts',
  'imei-check',
  'member-status',
  'quiz',
  'repair',
  'repairs',
  'reviews',
  'swap',
  'unlock-orders',
  'storefront',
]);

export const ROW6_API_METHODS: Readonly<Record<string, readonly string[]>> = {
  '/api/forms/submit': ['POST', 'OPTIONS'],
  '/api/newsletter/subscribe': ['POST', 'OPTIONS'],
  '/api/platform/events': ['POST', 'OPTIONS'],
  '/api/events': ['POST', 'OPTIONS'],
  '/api/storefront/product-requests': ['POST', 'OPTIONS'],
  '/api/storefront/social-proof': ['GET', 'HEAD', 'OPTIONS'],
};

export const ROW7_EXACT_PATHS = new Set([
  '/about',
  '/contact',
  '/faq',
  '/returns',
  '/shipping',
  '/warranty',
  '/black-friday',
]);

export const ROW7_CATEGORY_HUB_SEGMENTS = new Set([
  'best-under',
  'brands',
  'compare',
  'graphics',
]);

export const ROW8_MULTI_SEGMENT_PREFIXES = new Set([
  'products',
  'product',
  'collections',
  'pages',
]);

export const METADATA_ICON_PATTERN =
  /^\/(?:icon|apple-icon|apple-touch-icon|apple-touch-icon-precomposed)(?:\d+)?(?:-\d+x\d+)?(?:\.(?:ico|png|svg|jpg|jpeg|webp|avif))?$/i;
