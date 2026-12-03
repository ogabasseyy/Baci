export function buildDeclaredRouteMatcherSnippet(): string {
  return `
const RM_DECODE_URI = decodeURIComponent;
const RM_FN_CALL = Function.prototype.call;
const RM_STR_INDEX_OF = RM_FN_CALL.bind(String.prototype.indexOf);
const RM_STR_SLICE = RM_FN_CALL.bind(String.prototype.slice);
const RM_STR_CHAR_CODE_AT = RM_FN_CALL.bind(String.prototype.charCodeAt);
const RM_STR_TO_LOWER = RM_FN_CALL.bind(String.prototype.toLowerCase);
const RM_RE_TEST = RM_FN_CALL.bind(RegExp.prototype.test);
const RM_SET_HAS = RM_FN_CALL.bind(Set.prototype.has);
const RM_OBJ_CREATE = Object.create;
const RM_OBJ_FREEZE = Object.freeze;
const RM_CATEGORIZED_PDP_PATH_RE = /^\\/[a-z0-9-]+\\/[a-z0-9-]+$/;
const RM_CATEGORIZED_PDP_RESERVED_FIRST = new Set(
  'about|account|api|auth|blog|cart|category|checkout|collections|compare|contact|delete-account|faq|feeds|gift-cards|imei-check|llms-full.txt|llms.txt|member-status|my-account|order-success|pages|privacy|privacy-policy|product|product-category|products|published|quiz|receipts|repair|repairs|returns|reviews|rewards|robots.txt|search|shipping|sitemap|storefront|swap|terms|terms-and-conditions|terms-of-service|track-order|wallet|warranty|wishlist|_baci'.split('|')
);
const RM_NON_SLUG_PRODUCT_PARAMS = new Set(
  'id|sku|productId|variant|variantId'.split('|')
);

function rmHasControlOrBackslash(str) {
  for (let i = 0; i < str.length; i++) {
    const code = RM_STR_CHAR_CODE_AT(str, i);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) return true;
  }
  return false;
}

function rmStartsWith(str, prefix) {
  return typeof str === 'string' && str.length >= prefix.length && RM_STR_SLICE(str, 0, prefix.length) === prefix;
}

function rmIsCanonicalPathname(pathname) {
  if (typeof pathname !== 'string' || pathname.length === 0) return false;
  if (!rmStartsWith(pathname, '/') || rmHasControlOrBackslash(pathname)) return false;
  if (pathname === '/') return true;
  if (RM_STR_SLICE(pathname, pathname.length - 1) === '/') return false;
  return RM_STR_INDEX_OF(pathname, '//') === -1;
}

function rmSplitPathSegments(pathname) {
  const box = RM_OBJ_CREATE(null);
  if (pathname === '/') {
    box.length = 0;
    return box;
  }
  let count = 0;
  let cursor = 1;
  const len = pathname.length;
  while (cursor <= len) {
    const slash = RM_STR_INDEX_OF(pathname, '/', cursor);
    const end = slash === -1 ? len : slash;
    box[count] = RM_STR_SLICE(pathname, cursor, end);
    count += 1;
    if (slash === -1) break;
    cursor = slash + 1;
  }
  box.length = count;
  return box;
}

function safeDecodeSegment(raw) {
  try {
    const decoded = RM_DECODE_URI(raw);
    if (!decoded || RM_STR_INDEX_OF(decoded, '/') !== -1 || rmHasControlOrBackslash(decoded)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function isDynamicRouteSegment(seg) {
  return (
    rmStartsWith(seg, ':') ||
    (rmStartsWith(seg, '[') && seg.length >= 2 && RM_STR_SLICE(seg, seg.length - 1) === ']')
  );
}

const RANKED_DECLARED_ROUTES = RM_OBJ_FREEZE(
  (Array.isArray(DECLARED_ROUTES) ? DECLARED_ROUTES : [])
    .filter((route) => rmIsCanonicalPathname(route?.path))
    .map((route, idx) => {
      const parsedBox = rmSplitPathSegments(route.path);
      const segs = [];
      const dynFlags = [];
      let staticCount = 0;
      for (let i = 0; i < parsedBox.length; i++) {
        const s = parsedBox[i];
        const dyn = isDynamicRouteSegment(s);
        segs[i] = s;
        dynFlags[i] = dyn;
        if (!dyn) staticCount += 1;
      }
      return RM_OBJ_FREEZE({
        route: RM_OBJ_FREEZE({ path: route?.path, view: route?.view }),
        idx,
        segs: RM_OBJ_FREEZE(segs),
        dynFlags: RM_OBJ_FREEZE(dynFlags),
        staticCount,
      });
    })
    .sort((a, b) => {
      if (b.staticCount !== a.staticCount) return b.staticCount - a.staticCount;
      const minLen = Math.min(a.dynFlags.length, b.dynFlags.length);
      for (let i = 0; i < minLen; i++) {
        if (a.dynFlags[i] !== b.dynFlags[i]) return a.dynFlags[i] ? 1 : -1;
      }
      return a.idx - b.idx;
    })
);

function matchDeclaredRoute(pathname) {
  if (!rmIsCanonicalPathname(pathname)) return null;
  if (pathname === '/_baci' || rmStartsWith(pathname, '/_baci/')) return null;
  const reqSegs = rmSplitPathSegments(pathname);
  if (reqSegs.length > 0) {
    const firstDec = safeDecodeSegment(reqSegs[0]);
    if (firstDec !== null && RM_STR_TO_LOWER(firstDec) === '_baci') return null;
  }
  for (let eIdx = 0; eIdx < RANKED_DECLARED_ROUTES.length; eIdx++) {
    const { route, segs, dynFlags } = RANKED_DECLARED_ROUTES[eIdx];
    if (segs.length !== reqSegs.length) continue;
    const params = RM_OBJ_CREATE(null);
    let matched = true;
    for (let i = 0; i < segs.length; i++) {
      const pat = segs[i];
      const seg = reqSegs[i];
      if (dynFlags[i]) {
        const decoded = safeDecodeSegment(seg);
        if (decoded === null) return { view: 'bad_request', params: RM_OBJ_CREATE(null) };
        const pName = rmStartsWith(pat, ':') ? RM_STR_SLICE(pat, 1) : RM_STR_SLICE(pat, 1, -1);
        params[pName] = decoded;
      } else if (pat !== seg) {
        matched = false;
        break;
      }
    }
    if (matched) return { view: route.view, params };
  }
  return null;
}

function matchCategorizedProductAlias(pathname) {
  if (typeof pathname !== 'string' || !RM_RE_TEST(RM_CATEGORIZED_PDP_PATH_RE, pathname)) {
    return null;
  }
  let singleProdSeg = '';
  for (let i = 0; i < RANKED_DECLARED_ROUTES.length; i++) {
    const entry = RANKED_DECLARED_ROUTES[i];
    if (
      entry.route.view === 'product' &&
      entry.segs.length === 2 &&
      entry.segs[0] === 'products' &&
      entry.dynFlags[1]
    ) {
      const pat = entry.segs[1];
      const cand = rmStartsWith(pat, ':') ? RM_STR_SLICE(pat, 1) : RM_STR_SLICE(pat, 1, -1);
      if (cand && !RM_SET_HAS(RM_NON_SLUG_PRODUCT_PARAMS, cand)) {
        if (singleProdSeg && singleProdSeg !== cand) return null;
        singleProdSeg = cand;
      }
    }
  }
  if (!singleProdSeg) return null;
  const reqSegs = rmSplitPathSegments(pathname);
  const family = reqSegs[0];
  const handle = reqSegs[1];
  if (!family || !handle || RM_SET_HAS(RM_CATEGORIZED_PDP_RESERVED_FIRST, family) || handle === 'compare') {
    return null;
  }
  const params = RM_OBJ_CREATE(null);
  params[singleProdSeg] = handle;
  params.categorySlug = family;
  return { view: 'product', params, isCategorizedAlias: true };
}
`;
}
