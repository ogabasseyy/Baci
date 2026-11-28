import { buildRuntimeEventIntrinsicsSnippet } from './runtime-event-intrinsics';

export function buildRuntimeNavigationBoundarySnippet(
  merchantSlug?: string
): string {
  const safeSlug =
    typeof merchantSlug === 'string' &&
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(merchantSlug)
      ? merchantSlug
      : '';
  const trustedCheckoutOrigin = safeSlug
    ? `https://${safeSlug}.usebaci.com`
    : '';
  return `${buildRuntimeEventIntrinsicsSnippet()}
const SVG_XLINK_NS = 'http://www.w3.org/1999/xlink';
const COMPILER_TRUSTED_CHECKOUT_ORIGIN = ${JSON.stringify(trustedCheckoutOrigin)};
const trustedDownloadAnchors = NATIVE_WEAKSET ? new NATIVE_WEAKSET() : null;

function readParsedUrlParts(rawUrl, baseUrl) {
  const u = baseUrl ? new NATIVE_URL(rawUrl, baseUrl) : new NATIVE_URL(rawUrl);
  return {
    origin: asTrustedString(readTrustedProp(GET_URL_ORIGIN, URL_PROTO, u, 'origin')),
    protocol: asTrustedString(readTrustedProp(GET_URL_PROTOCOL, URL_PROTO, u, 'protocol')),
    pathname: asTrustedString(readTrustedProp(GET_URL_PATHNAME, URL_PROTO, u, 'pathname')),
    href: asTrustedString(readTrustedProp(GET_URL_HREF, URL_PROTO, u, 'href')),
  };
}

function isSafeCheckoutHandoffPathname(pathname, allowCartHandoff) {
  if (
    typeof pathname !== 'string' ||
    RM_STR_INDEX_OF(pathname, '//') !== -1 ||
    RM_STR_INDEX_OF(pathname, '%') !== -1 ||
    RM_STR_INDEX_OF(pathname, '\\\\') !== -1
  ) {
    return false;
  }
  if (pathname === '/checkout' || rmStartsWith(pathname, '/checkout/')) return true;
  return !!(allowCartHandoff && pathname === '/cart');
}

function resolveAllowedStandaloneHref(rawUrl, trustedOrigin, authorizedHref, baseUrl) {
  if (typeof rawUrl !== 'string' || !hasHttpOriginPrefix(trustedOrigin)) return null;
  try {
    const parts = readParsedUrlParts(rawUrl, hasHttpOriginPrefix(baseUrl) ? baseUrl : trustedOrigin);
    if (!isHttpProtocol(parts.protocol)) return null;
    if (parts.pathname === '/_baci' || rmStartsWith(parts.pathname, '/_baci/')) return null;
    if (
      parts.protocol === 'https:' &&
      COMPILER_TRUSTED_CHECKOUT_ORIGIN !== '' &&
      parts.origin === COMPILER_TRUSTED_CHECKOUT_ORIGIN &&
      isSafeCheckoutHandoffPathname(parts.pathname, true)
    ) {
      return parts.href;
    }
    if (parts.origin !== trustedOrigin) return null;
    if (isSafeCheckoutHandoffPathname(parts.pathname, false)) return parts.href;
    if (authorizedHref && parts.href === authorizedHref) return parts.href;
    if (RANKED_DECLARED_ROUTES.length > 0) {
      const matched = matchDeclaredRoute(parts.pathname);
      if (matched === null || matched === undefined || matched.view === 'bad_request') return null;
    }
    return parts.href;
  } catch { return null; }
}

const NATIVE_LOCATION_ASSIGN =
  typeof window !== 'undefined' && typeof window.location?.assign === 'function'
    ? window.location.assign.bind(window.location)
    : null;
const NATIVE_WINDOW_OPEN =
  typeof window !== 'undefined' && typeof window.open === 'function'
    ? window.open.bind(window)
    : null;
const INITIAL_WINDOW_ORIGIN =
  typeof window !== 'undefined' && typeof window.location?.origin === 'string' ? window.location.origin : '';
let authorizedStandaloneNavHref = null;

function openAuthorizedStandaloneWindow(safeHref) {
  if (!NATIVE_WINDOW_OPEN) return null;
  const win = NATIVE_WINDOW_OPEN(safeHref, '_blank');
  if (win) { try { win.opener = null; } catch {} }
  return win;
}

function dispatchAuthorizedStandaloneLocationAssign(safePath) {
  if (!NATIVE_LOCATION_ASSIGN) return;
  let targetHref = null;
  try {
    if (hasHttpOriginPrefix(INITIAL_WINDOW_ORIGIN)) targetHref = readParsedUrlParts(safePath, INITIAL_WINDOW_ORIGIN).href;
  } catch {}
  authorizedStandaloneNavHref = targetHref;
  try { NATIVE_LOCATION_ASSIGN(safePath); } finally { authorizedStandaloneNavHref = null; }
}

function dispatchAuthorizedStandaloneDownload(safeHref, downloadName) {
  if (typeof document === 'undefined' || !document) return;
  const dlAnchor = CALL_DOC_CREATE_ELEM
    ? CALL_DOC_CREATE_ELEM(document, 'a')
    : !DOC_PROTO && typeof document.createElement === 'function'
      ? document.createElement('a')
      : null;
  if (!dlAnchor) return;
  if (CALL_ELEM_SET_ATTR) {
    CALL_ELEM_SET_ATTR(dlAnchor, 'href', safeHref);
    CALL_ELEM_SET_ATTR(dlAnchor, 'download', downloadName);
  } else if (!ELEM_PROTO && typeof dlAnchor.setAttribute === 'function') {
    dlAnchor.setAttribute('href', safeHref);
    dlAnchor.setAttribute('download', downloadName);
  } else {
    return;
  }
  if (trustedDownloadAnchors && CALL_WEAKSET_ADD) {
    try { CALL_WEAKSET_ADD(trustedDownloadAnchors, dlAnchor); } catch {}
  }
  authorizedStandaloneNavHref = safeHref;
  try {
    if (CALL_HTMLELEM_CLICK) CALL_HTMLELEM_CLICK(dlAnchor);
    else if (!HTMLELEM_PROTO && typeof dlAnchor.click === 'function') dlAnchor.click();
  } finally {
    authorizedStandaloneNavHref = null;
  }
}

function isQualifyingLinkActivationEvent(event) {
  if (!event) return false;
  const evType = asTrustedString(readTrustedProp(GET_EVENT_TYPE, EVENT_PROTO, event, 'type'));
  const btn = readTrustedProp(GET_MOUSE_BUTTON, MOUSE_EVENT_PROTO, event, 'button');
  if (evType === 'auxclick') return btn === 1;
  return evType === 'click' && (typeof btn !== 'number' || btn === 0);
}

function findActivatedAnchor(event) {
  const isAnchorNode = (n) => {
    if (!n || typeof n !== 'object') return false;
    const rawTag = readTrustedProp(GET_ELEM_TAG_NAME, ELEM_PROTO, n, 'tagName');
    const lowerTag = typeof rawTag === 'string' ? NATIVE_STR_TO_LOWER(rawTag) : '';
    return lowerTag === 'a' || lowerTag === 'area';
  };
  if (CALL_COMPOSED_PATH) {
    try {
      const path = CALL_COMPOSED_PATH(event);
      if (path && typeof path.length === 'number') {
        for (let i = 0; i < path.length; i++) if (isAnchorNode(path[i])) return path[i];
        return null;
      }
    } catch { if (EVENT_PROTO) return null; }
  }
  let node = readTrustedProp(GET_EVENT_TARGET, EVENT_PROTO, event, 'target');
  while (node && typeof node === 'object') {
    if (isAnchorNode(node)) return node;
    node = readTrustedProp(GET_NODE_PARENT, NODE_PROTO, node, 'parentNode') ?? (!NODE_PROTO ? node.parentElement : null);
  }
  return null;
}

function attachLinkActivationBoundary(isFramed) {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  const addWinListener = CALL_ET_ADD
    ? (t, fn, cap) => { try { CALL_ET_ADD(window, t, fn, cap); } catch { window.addEventListener(t, fn, cap); } }
    : window.addEventListener.bind(window);
  const readElemAttr = (el, name) => {
    if (!el) return null;
    if (CALL_ELEM_GET_ATTR) {
      try { return CALL_ELEM_GET_ATTR(el, name); } catch { if (ELEM_PROTO) return null; }
    }
    return !ELEM_PROTO && typeof el.getAttribute === 'function' ? el.getAttribute(name) : null;
  };
  const readElemAttrNs = (el, ns, localName) => {
    if (!el) return null;
    if (CALL_ELEM_GET_ATTR_NS) {
      try { return CALL_ELEM_GET_ATTR_NS(el, ns, localName); } catch { if (ELEM_PROTO) return null; }
    }
    return !ELEM_PROTO && typeof el.getAttributeNS === 'function' ? el.getAttributeNS(ns, localName) : null;
  };
  const executePendingLinkNav = (event, state) => {
    if (!state || state.done) return;
    state.done = true;
    if (wasMerchantPrevented(event)) return;
    if (state.download !== null) dispatchAuthorizedStandaloneDownload(state.href, state.download);
    else if (state.newTab) openAuthorizedStandaloneWindow(state.href);
    else dispatchAuthorizedStandaloneLocationAssign(state.href);
  };
  const onWindowCapture = (event) => {
    if (!isQualifyingLinkActivationEvent(event) || wasMerchantPrevented(event)) return;
    if (readTrustedProp(GET_EVENT_CANCELABLE, EVENT_PROTO, event, 'cancelable') === false) return;
    const foundAnchor = findActivatedAnchor(event);
    if (!foundAnchor) return;
    if (trustedDownloadAnchors && CALL_WEAKSET_HAS) {
      try { if (CALL_WEAKSET_HAS(trustedDownloadAnchors, foundAnchor)) return; } catch {}
    }
    // Suppress native hyperlink activation unconditionally in this trusted non-passive capture handler
    // so passive listeners calling stopPropagation() or bubble listeners mutating href/target cannot trigger live native navigation.
    if (!cancelNavigationEvent(event)) return;
    if (isFramed) return;
    if (readTrustedProp(GET_MOUSE_ALT, MOUSE_EVENT_PROTO, event, 'altKey') === true) return;
    const evType = asTrustedString(readTrustedProp(GET_EVENT_TYPE, EVENT_PROTO, event, 'type'));
    let normTarget = '';
    const rawTarget = readElemAttr(foundAnchor, 'target');
    if (typeof rawTarget === 'string') {
      normTarget = NATIVE_STR_TO_LOWER(NATIVE_STR_TRIM(rawTarget));
    } else {
      const xlinkShow = readElemAttrNs(foundAnchor, SVG_XLINK_NS, 'show');
      if (typeof xlinkShow === 'string') {
        const normShow = NATIVE_STR_TO_LOWER(NATIVE_STR_TRIM(xlinkShow));
        normTarget = normShow === 'new' ? '_blank' : normShow === 'replace' || normShow === '' ? '' : '_invalid';
      }
    }
    if (normTarget !== '' && normTarget !== '_self' && normTarget !== '_blank') return;
    let rawHref = readElemAttr(foundAnchor, 'href');
    if (typeof rawHref !== 'string') rawHref = readElemAttrNs(foundAnchor, SVG_XLINK_NS, 'href');
    if (typeof rawHref !== 'string') return;
    const trimmedHref = NATIVE_STR_TRIM(rawHref);
    const currentWinHref =
      typeof window.location?.href === 'string' && hasHttpOriginPrefix(window.location.href)
        ? window.location.href
        : INITIAL_WINDOW_ORIGIN;
    const docBase =
      rmStartsWith(trimmedHref, '#')
        ? currentWinHref
        : asTrustedString(readTrustedProp(GET_NODE_BASE_URI, NODE_PROTO, foundAnchor, 'baseURI')) ||
          (typeof document !== 'undefined' ? asTrustedString(readTrustedProp(GET_NODE_BASE_URI, NODE_PROTO, document, 'baseURI')) : '') ||
          currentWinHref;
    const allowedHref = resolveAllowedStandaloneHref(trimmedHref, INITIAL_WINDOW_ORIGIN, null, docBase);
    if (!allowedHref) return;
    const hasModifierOrAux =
      evType === 'auxclick' ||
      readTrustedProp(GET_MOUSE_META, MOUSE_EVENT_PROTO, event, 'metaKey') === true ||
      readTrustedProp(GET_MOUSE_CTRL, MOUSE_EVENT_PROTO, event, 'ctrlKey') === true ||
      readTrustedProp(GET_MOUSE_SHIFT, MOUSE_EVENT_PROTO, event, 'shiftKey') === true;
    const rawDownload = readElemAttr(foundAnchor, 'download');
    const isSameOriginDest =
      allowedHref === INITIAL_WINDOW_ORIGIN || rmStartsWith(allowedHref, INITIAL_WINDOW_ORIGIN + '/');
    const downloadName = isSameOriginDest && !hasModifierOrAux && typeof rawDownload === 'string' ? rawDownload : null;
    const wantsNewTab = downloadName === null && (normTarget === '_blank' || hasModifierOrAux);
    const state = { href: allowedHref, newTab: wantsNewTab, download: downloadName, done: false };
    schedulePostDispatchTask(() => executePendingLinkNav(event, state));
  };
  addWinListener('click', onWindowCapture, true);
  addWinListener('auxclick', onWindowCapture, true);
}

function installRuntimeNavigationBoundary() {
  if (typeof window === 'undefined') return false;
  try { lockDomBoundaryIntrinsics(); } catch { return false; }
  const isFramed = !!(window.parent && window.parent !== window);
  const navApi = window.navigation;
  const navEventsActive = !!(
    navApi &&
    typeof navApi.addEventListener === 'function' &&
    navApi.currentEntry !== null &&
    navApi.currentEntry !== undefined &&
    hasHttpOriginPrefix(INITIAL_WINDOW_ORIGIN)
  );
  if (!isFramed && !navEventsActive) return false;
  attachLinkActivationBoundary(isFramed);
  if (!navEventsActive) return true;
  navApi.addEventListener('navigate', (event) => {
    if (!event) return;
    if (wasMerchantPrevented(event)) return;
    if (readTrustedProp(GET_EVENT_CANCELABLE, EVENT_PROTO, event, 'cancelable') !== true) return;
    if (readTrustedProp(GET_NAV_HASH_CHANGE, NAV_EVENT_PROTO, event, 'hashChange') === true) return;
    if (isFramed) { cancelNavigationEvent(event); return; }
    const destObj = readTrustedProp(GET_NAV_DESTINATION, NAV_EVENT_PROTO, event, 'destination');
    const rawUrl = readTrustedProp(GET_NAV_DEST_URL, NAV_DEST_PROTO, destObj, 'url');
    if (!resolveAllowedStandaloneHref(rawUrl, INITIAL_WINDOW_ORIGIN, authorizedStandaloneNavHref, INITIAL_WINDOW_ORIGIN)) {
      cancelNavigationEvent(event);
    }
  });
  return true;
}
`;
}
