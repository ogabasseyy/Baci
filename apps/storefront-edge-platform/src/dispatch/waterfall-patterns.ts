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
  '/api/blog/exit-preview': ['GET', 'HEAD', 'OPTIONS'],
  '/api/blog/preview': ['GET', 'HEAD', 'OPTIONS'],
  '/api/csrf': ['GET', 'HEAD', 'OPTIONS'],
  '/api/forms/submit': ['POST', 'OPTIONS'],
  '/api/newsletter/subscribe': ['POST', 'DELETE', 'OPTIONS'],
  '/api/platform/events': ['POST', 'OPTIONS'],
  '/api/events': ['POST', 'OPTIONS'],
  '/api/storefront/auth/session': ['GET', 'HEAD', 'OPTIONS'],
  '/api/storefront/cart': ['GET', 'HEAD', 'POST', 'OPTIONS'],
  '/api/storefront/cart/account': ['GET', 'HEAD', 'POST', 'OPTIONS'],
  '/api/storefront/cart/bootstrap': ['POST', 'OPTIONS'],
  '/api/storefront/cart/checkout': ['POST', 'OPTIONS'],
  '/api/storefront/cart/checkout/reconcile': ['POST', 'OPTIONS'],
  '/api/storefront/cart/commands': ['POST', 'OPTIONS'],
  '/api/storefront/cart/continuity': ['GET', 'HEAD', 'OPTIONS'],
  '/api/storefront/cart/handoff': ['GET', 'HEAD', 'POST', 'OPTIONS'],
  '/api/storefront/cart/handoff/redeem': ['POST', 'OPTIONS'],
  '/api/storefront/cart/legacy': ['POST', 'OPTIONS'],
  '/api/storefront/cart/realtime': ['GET', 'HEAD', 'OPTIONS'],
  '/api/storefront/cart/session/revoke': ['POST', 'OPTIONS'],
  '/api/storefront/product-requests': ['POST', 'OPTIONS'],
  '/api/storefront/products': ['GET', 'HEAD', 'OPTIONS'],
  '/api/storefront/social-proof': ['GET', 'HEAD', 'OPTIONS'],
};

export const ROW3_EXACT_MACHINE_PATHS = new Set([
  '/0751d5c882ab3d7c013ecbfe9e624d71.txt',
  '/ads.txt',
  '/agent-commerce.json',
  '/agent-trust.json',
  '/app-ads.txt',
  '/apple-app-site-association',
  '/auth.md',
  '/auth/confirm',
  '/blog/feed.xml',
  '/blog/news-sitemap.xml',
  '/blog/rss.xml',
  '/blog/sitemap.xml',
  '/favicon.ico',
  '/llms-full.txt',
  '/llms.txt',
  '/manifest.webmanifest',
  '/news-sitemap.xml',
  '/openapi.json',
  '/robots.txt',
  '/sitemap.xml',
]);

export const ROW7_EXACT_PATHS = new Set([
  '/about',
  '/contact',
  '/faq',
  '/returns',
  '/search',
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

const LEGACY_BLOG_ORIGIN_SECOND_SEGMENTS = new Set([
  'wp-admin',
  'wp-login.php',
  'xmlrpc.php',
  'shopdetail',
  'zhhant',
  'product',
]);

export function isLegacyBlogOriginOnlyPath(
  segments: readonly string[]
): boolean {
  if ((segments[0] ?? '').toLowerCase() !== 'blog' || segments.length < 2) {
    return false;
  }
  const second = (segments[1] ?? '').toLowerCase();
  if (LEGACY_BLOG_ORIGIN_SECOND_SEGMENTS.has(second)) return true;
  return (
    segments.length >= 3 &&
    second === 'category' &&
    (segments[2] ?? '').toLowerCase() === 'product'
  );
}

export function isOriginNextAssetPath(normPath: string): boolean {
  if (normPath.includes('..') || /%2e/i.test(normPath)) return false;
  return (
    normPath === '/_next/image' ||
    (normPath.startsWith('/_next/static/') &&
      normPath.length > '/_next/static/'.length)
  );
}

export function isRow3MachineOrMetadataPath(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  if (
    ROW3_EXACT_MACHINE_PATHS.has(lower) ||
    lower.endsWith('.md') ||
    METADATA_ICON_PATTERN.test(pathname)
  ) {
    return true;
  }
  return (
    lower.startsWith('/.well-known/') ||
    lower === '/.well-known' ||
    lower.startsWith('/opengraph-image') ||
    lower.startsWith('/feeds/') ||
    lower === '/feeds' ||
    lower === '/sitemap' ||
    lower.startsWith('/sitemap/')
  );
}

export function isRow7AuthorityOrContentPath(
  segments: readonly string[]
): boolean {
  if (segments.length === 0) return false;
  const first = (segments[0] ?? '').toLowerCase();
  const joined = `/${segments.map((s) => s.toLowerCase()).join('/')}`;
  if (ROW7_EXACT_PATHS.has(joined)) return true;
  if (
    first === 'blog' ||
    first === 'compare' ||
    first.startsWith('privacy') ||
    first.startsWith('terms')
  ) {
    return true;
  }
  if (segments.length >= 2) {
    const second = (segments[1] ?? '').toLowerCase();
    if (ROW7_CATEGORY_HUB_SEGMENTS.has(second)) return true;
  }
  return false;
}

export function isRow8StorefrontPath(segments: readonly string[]): boolean {
  if (segments.length === 0) return true;
  const first = (segments[0] ?? '').toLowerCase();
  if (first === 'api' || first.startsWith('_')) return false;
  if (segments.length === 1 || segments.length === 2) return true;
  return ROW8_MULTI_SEGMENT_PREFIXES.has(first);
}

export function decodeAndNormalizeWaterfallPathname(rawPathname: string):
  | {
      ok: true;
      normPath: string;
      encodedPath: string;
      segments: string[];
    }
  | { ok: false } {
  if (!rawPathname || rawPathname === '/') {
    return { ok: true, normPath: '/', encodedPath: '/', segments: [] };
  }
  if (
    /%(?:2f|5c|00)/i.test(rawPathname) ||
    rawPathname.includes('\\') ||
    rawPathname.includes('\0')
  ) {
    return { ok: false };
  }
  const collapsed = rawPathname.replace(/\/{2,}/g, '/');
  const trimmed =
    collapsed.length > 1 && collapsed.endsWith('/')
      ? collapsed.slice(0, -1)
      : collapsed;
  if (trimmed === '/') {
    return { ok: true, normPath: '/', encodedPath: '/', segments: [] };
  }
  const decodedSegs: string[] = [];
  for (const rawSeg of trimmed.slice(1).split('/')) {
    let seg: string;
    try {
      seg = decodeURIComponent(rawSeg);
    } catch {
      return { ok: false };
    }
    if (
      !seg ||
      seg === '.' ||
      seg === '..' ||
      seg.includes('/') ||
      seg.includes('\\') ||
      seg.includes('\0')
    ) {
      return { ok: false };
    }
    decodedSegs.push(seg);
  }
  return {
    ok: true,
    normPath: `/${decodedSegs.join('/')}`,
    encodedPath: `/${decodedSegs.map((s) => encodeURIComponent(s)).join('/')}`,
    segments: decodedSegs,
  };
}
