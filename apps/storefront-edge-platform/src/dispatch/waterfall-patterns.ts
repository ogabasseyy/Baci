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
  'santa-savings',
  'swap',
  'unlock-orders',
  'storefront',
]);

export const ROW6_API_METHODS: Readonly<Record<string, readonly string[]>> = {
  '/api/forms/submit': ['POST', 'OPTIONS'],
  '/api/newsletter/subscribe': ['POST', 'DELETE', 'OPTIONS'],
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
  '/pages/about',
  '/pages/blog',
  '/pages/contact',
  '/pages/faq',
  '/pages/privacy',
  '/pages/rewards',
  '/pages/terms',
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

export const FRAME_ERROR_ASSET_RE =
  /^\/_baci\/assets\/frame-error\.[a-f0-9]{12}\.js$/i;
export const DECLARED_ROOT_ASSET_RE = /^\/assets\/([a-z0-9-]{1,80})$/;
export const PUBLISHED_DECLARED_ASSET_RE =
  /^\/published\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\/([a-f0-9]{64})\/assets\/([a-z0-9-]{1,80})$/i;

export function isOriginNextAssetPath(normPath: string): boolean {
  if (normPath.includes('..') || /%2e/i.test(normPath)) return false;
  return (
    normPath === '/_next/image' ||
    (normPath.startsWith('/_next/static/') &&
      normPath.length > '/_next/static/'.length)
  );
}
