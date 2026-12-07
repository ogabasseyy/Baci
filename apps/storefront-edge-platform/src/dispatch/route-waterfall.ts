import { isQueryDependentOriginOverride } from './request-overrides';
import {
  DECLARED_ROOT_ASSET_RE,
  decodeAndNormalizeWaterfallPathname,
  FRAME_ERROR_ASSET_RE,
  isLegacyBlogOriginOnlyPath,
  isOriginNextAssetPath,
  isRow3MachineOrMetadataPath,
  isRow7AuthorityOrContentPath,
  isRow8StorefrontPath,
  PUBLISHED_DECLARED_ASSET_RE,
  ROW4_COMMERCE_SEGMENTS,
  ROW6_API_METHODS,
} from './waterfall-patterns';

export { decodeAndNormalizeWaterfallPathname } from './waterfall-patterns';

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

export function doesManifestClaimPath(
  pathname: string,
  claimedPatterns: readonly string[]
): boolean {
  const decoded = decodeAndNormalizeWaterfallPathname(pathname);
  if (!decoded.ok) return false;
  const { normPath: norm, segments: pathSegs } = decoded;
  for (const rawPattern of claimedPatterns) {
    const patDecoded = decodeAndNormalizeWaterfallPathname(rawPattern.trim());
    if (!patDecoded.ok) continue;
    const { normPath: pattern, segments: patSegs } = patDecoded;
    if (pattern === norm) return true;
    if (pattern === '/' || patSegs.length !== pathSegs.length) continue;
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
  searchParams?: URLSearchParams;
  hasNextActionHeader?: boolean;
}): WaterfallDecision {
  const method = input.method.toUpperCase();
  const isReadMethod = method === 'GET' || method === 'HEAD';
  const decoded = decodeAndNormalizeWaterfallPathname(input.pathname);
  if (!decoded.ok) {
    return { row: 9, action: 'terminal', status: 404 };
  }
  const { normPath, encodedPath, segments } = decoded;
  const firstSegLower = (segments[0] ?? '').toLowerCase();
  const bridgeOrAsset = classifyGovernedBridgeOrAsset(
    normPath,
    method,
    isReadMethod
  );

  // Row 1: /sw.js, /service-worker.js -> Edge SW Tombstone (both production and preview hosts)
  if (normPath === '/sw.js' || normPath === '/service-worker.js') {
    return isReadMethod
      ? { row: 1, action: 'sw-tombstone' }
      : { row: 9, action: 'terminal', status: 405, allow: 'GET, HEAD' };
  }

  // Preview hosts (*.baci-preview.com) serve ONLY SW tombstones, static R2 assets, /__studio-frame, and non-reserved User Worker routes.
  if (input.hostKind === 'preview') {
    if (bridgeOrAsset) return bridgeOrAsset;
    if (
      normPath === '/__studio-frame' ||
      (firstSegLower !== 'api' &&
        !ROW4_COMMERCE_SEGMENTS.has(firstSegLower) &&
        !isRow3MachineOrMetadataPath(normPath) &&
        (doesManifestClaimPath(normPath, input.claimedRoutes) ||
          isRow8StorefrontPath(segments)))
    ) {
      return isReadMethod
        ? { row: 8, action: 'user-worker' }
        : { row: 9, action: 'terminal', status: 405, allow: 'GET, HEAD' };
    }
    return { row: 9, action: 'terminal', status: 404 };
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
  // (except explicit Next.js Server Action POST /repair which proxies directly to origin)
  if (
    input.hasNextActionHeader &&
    method === 'POST' &&
    normPath === '/repair'
  ) {
    return { row: 7, action: 'proxy-origin' };
  }
  if (firstSegLower && ROW4_COMMERCE_SEGMENTS.has(firstSegLower)) {
    return { row: 4, action: 'redirect-platform', targetPath: encodedPath };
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

  // Row 7: Next.js static chunks/images, MCP/server-action rewrites, and blog/legal/authority hubs
  if (
    normPath === '/mcp/sse' ||
    normPath === '/mcp/messages' ||
    (normPath === '/analytics/conversion' && method === 'POST') ||
    (input.hasNextActionHeader &&
      method === 'POST' &&
      segments.length === 2 &&
      firstSegLower === 'blog')
  ) {
    return { row: 7, action: 'proxy-origin' };
  }
  if (isOriginNextAssetPath(normPath)) {
    return isReadMethod
      ? { row: 7, action: 'proxy-origin' }
      : { row: 9, action: 'terminal', status: 405, allow: 'GET, HEAD' };
  }
  if (isRow7AuthorityOrContentPath(segments)) {
    if (isLegacyBlogOriginOnlyPath(segments)) {
      return { row: 7, action: 'proxy-origin' };
    }
    if (!isReadMethod) {
      return { row: 9, action: 'terminal', status: 405, allow: 'GET, HEAD' };
    }
    if (
      doesManifestClaimPath(normPath, input.claimedRoutes) &&
      !isQueryDependentOriginOverride(normPath, segments, input.searchParams)
    ) {
      return { row: 7, action: 'user-worker' };
    }
    return { row: 7, action: 'proxy-origin' };
  }

  // Row 8: Merchant User Worker storefront routes
  if (
    doesManifestClaimPath(normPath, input.claimedRoutes) ||
    isRow8StorefrontPath(segments)
  ) {
    if (!isReadMethod) {
      return { row: 9, action: 'terminal', status: 405, allow: 'GET, HEAD' };
    }
    if (
      isQueryDependentOriginOverride(normPath, segments, input.searchParams)
    ) {
      return { row: 7, action: 'proxy-origin' };
    }
    return { row: 8, action: 'user-worker' };
  }

  // Row 9: Terminal 404
  return { row: 9, action: 'terminal', status: 404 };
}
