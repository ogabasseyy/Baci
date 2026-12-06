import {
  DECLARED_ROOT_ASSET_RE,
  FRAME_ERROR_ASSET_RE,
  isOriginNextAssetPath,
  METADATA_ICON_PATTERN,
  PUBLISHED_DECLARED_ASSET_RE,
  ROW4_COMMERCE_SEGMENTS,
  ROW6_API_METHODS,
  ROW7_CATEGORY_HUB_SEGMENTS,
  ROW7_EXACT_PATHS,
  ROW8_MULTI_SEGMENT_PREFIXES,
} from './waterfall-patterns';

export type HostKind = 'isolated' | 'preview' | 'custom-domain';

export type WaterfallDecision =
  | { row: 1; action: 'sw-tombstone' }
  | {
      row: 2;
      action: 'r2-asset';
      assetSubpath: string;
      expectedSlug?: string;
    }
  | { row: 3 | 6 | 7; action: 'proxy-origin' }
  | { row: 4 | 5; action: 'redirect-platform'; targetPath: string }
  | { row: 3 | 5 | 7 | 8; action: 'user-worker' }
  | { row: 9; action: 'terminal'; status: 404 | 405; allow?: string };

function normalizePathname(rawPathname: string): string {
  if (!rawPathname || rawPathname === '/') return '/';
  const collapsed = rawPathname.replace(/\/{2,}/g, '/');
  return collapsed.length > 1 && collapsed.endsWith('/')
    ? collapsed.slice(0, -1)
    : collapsed;
}

export function doesManifestClaimPath(
  pathname: string,
  claimedPatterns: readonly string[]
): boolean {
  const norm = normalizePathname(pathname);
  const pathSegs = norm === '/' ? [] : norm.slice(1).split('/');
  for (const rawPattern of claimedPatterns) {
    const pattern = normalizePathname(rawPattern.trim());
    if (pattern === norm) return true;
    if (pattern === '/') continue;
    const patSegs = pattern.slice(1).split('/');
    if (patSegs.length !== pathSegs.length) continue;
    let matched = true;
    for (let i = 0; i < patSegs.length; i++) {
      const pSeg = patSegs[i] ?? '';
      const actual = pathSegs[i] ?? '';
      if (
        pSeg.startsWith(':') ||
        (pSeg.startsWith('[') && pSeg.endsWith(']'))
      ) {
        if (!actual) {
          matched = false;
          break;
        }
        continue;
      }
      if (pSeg !== actual) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

function isRow3MachineOrMetadataPath(pathname: string): boolean {
  if (
    pathname === '/apple-app-site-association' ||
    pathname === '/favicon.ico' ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/robots.txt' ||
    pathname === '/sitemap.xml' ||
    pathname === '/news-sitemap.xml' ||
    METADATA_ICON_PATTERN.test(pathname)
  ) {
    return true;
  }
  return (
    pathname.startsWith('/.well-known/') ||
    pathname === '/.well-known' ||
    pathname.startsWith('/opengraph-image') ||
    pathname.startsWith('/feeds/') ||
    pathname === '/feeds' ||
    pathname === '/sitemap' ||
    pathname.startsWith('/sitemap/')
  );
}

function isRow7AuthorityOrContentPath(segments: readonly string[]): boolean {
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

function isRow8StorefrontPath(segments: readonly string[]): boolean {
  if (segments.length === 0) return true;
  const first = (segments[0] ?? '').toLowerCase();
  if (first === 'api' || first.startsWith('_')) return false;
  if (segments.length === 1 || segments.length === 2) return true;
  return ROW8_MULTI_SEGMENT_PREFIXES.has(first);
}

function classifyGovernedBridgeOrAsset(
  normPath: string,
  method: string,
  isReadMethod: boolean
): WaterfallDecision | null {
  if (normPath === '/_baci/catalog' || FRAME_ERROR_ASSET_RE.test(normPath)) {
    return isReadMethod || method === 'OPTIONS'
      ? { row: 8, action: 'user-worker' }
      : {
          row: 9,
          action: 'terminal',
          status: 405,
          allow: 'GET, HEAD, OPTIONS',
        };
  }
  if (normPath.startsWith('/_baci/assets/')) {
    const sub = normPath.slice('/_baci/assets/'.length);
    if (!sub) return { row: 9, action: 'terminal', status: 404 };
    return isReadMethod
      ? { row: 2, action: 'r2-asset', assetSubpath: sub }
      : { row: 9, action: 'terminal', status: 405, allow: 'GET, HEAD' };
  }
  const rootAsset = DECLARED_ROOT_ASSET_RE.exec(normPath);
  if (rootAsset) {
    return isReadMethod
      ? { row: 2, action: 'r2-asset', assetSubpath: `declared/${rootAsset[1]}` }
      : { row: 9, action: 'terminal', status: 405, allow: 'GET, HEAD' };
  }
  const pubAsset = PUBLISHED_DECLARED_ASSET_RE.exec(normPath);
  if (pubAsset) {
    return isReadMethod
      ? {
          row: 2,
          action: 'r2-asset',
          assetSubpath: `${(pubAsset[2] ?? '').toLowerCase()}/declared/${pubAsset[3]}`,
          expectedSlug: (pubAsset[1] ?? '').toLowerCase(),
        }
      : { row: 9, action: 'terminal', status: 405, allow: 'GET, HEAD' };
  }
  return null;
}

export function classifyDispatchWaterfall(input: {
  method: string;
  pathname: string;
  hostKind: HostKind;
  claimedRoutes: readonly string[];
}): WaterfallDecision {
  const method = input.method.toUpperCase();
  const isReadMethod = method === 'GET' || method === 'HEAD';
  const normPath = normalizePathname(input.pathname);
  const segments = normPath === '/' ? [] : normPath.slice(1).split('/');
  const firstSegLower = (segments[0] ?? '').toLowerCase();
  const bridgeOrAsset = classifyGovernedBridgeOrAsset(
    normPath,
    method,
    isReadMethod
  );

  // Preview hosts (*.baci-preview.com) serve ONLY static R2 assets, /__studio-frame, and User Worker routes.
  if (input.hostKind === 'preview') {
    if (bridgeOrAsset) return bridgeOrAsset;
    if (
      normPath === '/__studio-frame' ||
      doesManifestClaimPath(normPath, input.claimedRoutes) ||
      (firstSegLower !== 'api' &&
        !ROW4_COMMERCE_SEGMENTS.has(firstSegLower) &&
        !isRow3MachineOrMetadataPath(normPath) &&
        isRow8StorefrontPath(segments))
    ) {
      return isReadMethod
        ? { row: 8, action: 'user-worker' }
        : { row: 9, action: 'terminal', status: 405, allow: 'GET, HEAD' };
    }
    return { row: 9, action: 'terminal', status: 404 };
  }

  // Row 1: /sw.js, /service-worker.js -> Edge SW Tombstone
  if (normPath === '/sw.js' || normPath === '/service-worker.js') {
    return isReadMethod
      ? { row: 1, action: 'sw-tombstone' }
      : { row: 9, action: 'terminal', status: 405, allow: 'GET, HEAD' };
  }

  // Row 2 & governed catalog bridge: /_baci/catalog, /_baci/assets/**, /assets/<id>, /published/<slug>/<digest>/assets/<id>
  if (bridgeOrAsset) return bridgeOrAsset;

  // Row 3: /.well-known/**, sitemaps, feeds, icons, root /opengraph-image*
  if (isRow3MachineOrMetadataPath(normPath)) {
    if (
      normPath === '/opengraph-image' &&
      doesManifestClaimPath('/opengraph-image', input.claimedRoutes)
    ) {
      return isReadMethod
        ? { row: 3, action: 'user-worker' }
        : { row: 9, action: 'terminal', status: 405, allow: 'GET, HEAD' };
    }
    const wellKnown =
      normPath === '/.well-known' || normPath.startsWith('/.well-known/');
    if (
      isReadMethod ||
      method === 'OPTIONS' ||
      (wellKnown && method === 'POST')
    ) {
      return { row: 3, action: 'proxy-origin' };
    }
    return {
      row: 9,
      action: 'terminal',
      status: 405,
      allow: wellKnown ? 'GET, HEAD, OPTIONS, POST' : 'GET, HEAD, OPTIONS',
    };
  }

  // Row 4: Commerce, account, repair, swap, quiz, wallet -> 307 to <slug>.usebaci.com
  if (firstSegLower && ROW4_COMMERCE_SEGMENTS.has(firstSegLower)) {
    return { row: 4, action: 'redirect-platform', targetPath: normPath };
  }

  // Row 5: /cart -> User Worker if claimed, else 307 to <slug>.usebaci.com/cart
  if (normPath === '/cart') {
    if (!isReadMethod) {
      return { row: 9, action: 'terminal', status: 405, allow: 'GET, HEAD' };
    }
    return doesManifestClaimPath('/cart', input.claimedRoutes)
      ? { row: 5, action: 'user-worker' }
      : { row: 5, action: 'redirect-platform', targetPath: '/cart' };
  }

  // Row 6: Public form/newsletter/events/social-proof API endpoints
  if (firstSegLower === 'api') {
    const allowedMethods = ROW6_API_METHODS[normPath];
    if (!allowedMethods) {
      return { row: 9, action: 'terminal', status: 404 };
    }
    return allowedMethods.includes(method)
      ? { row: 6, action: 'proxy-origin' }
      : {
          row: 9,
          action: 'terminal',
          status: 405,
          allow: allowedMethods.join(', '),
        };
  }

  // Row 7: Next.js static chunks/images needed by unclaimed origin fallback pages + blog/legal/authority hubs
  if (isOriginNextAssetPath(normPath)) {
    return isReadMethod
      ? { row: 7, action: 'proxy-origin' }
      : { row: 9, action: 'terminal', status: 405, allow: 'GET, HEAD' };
  }
  if (isRow7AuthorityOrContentPath(segments)) {
    if (!isReadMethod) {
      return { row: 9, action: 'terminal', status: 405, allow: 'GET, HEAD' };
    }
    return doesManifestClaimPath(normPath, input.claimedRoutes)
      ? { row: 7, action: 'user-worker' }
      : { row: 7, action: 'proxy-origin' };
  }

  // Row 8: Merchant User Worker storefront routes
  if (
    doesManifestClaimPath(normPath, input.claimedRoutes) ||
    isRow8StorefrontPath(segments)
  ) {
    return isReadMethod
      ? { row: 8, action: 'user-worker' }
      : { row: 9, action: 'terminal', status: 405, allow: 'GET, HEAD' };
  }

  // Row 9: Terminal 404
  return { row: 9, action: 'terminal', status: 404 };
}
