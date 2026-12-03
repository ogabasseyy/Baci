import { buildFramedFormSubmitSnippet } from './framed-form-submit-snippet';
import { buildRuntimeNavigationBoundarySnippet } from './runtime-navigation-boundary';

export function buildFramedAnchorInterceptorSnippet(
  merchantSlug?: string
): string {
  return `
${buildRuntimeNavigationBoundarySnippet(merchantSlug)}

function readDomStringAttr(el, attrName, propName) {
  if (!el) return null;
  if (typeof el.hasAttribute === 'function' && typeof el.getAttribute === 'function') {
    return el.hasAttribute(attrName) ? el.getAttribute(attrName) : null;
  }
  if (typeof el.getAttribute === 'function') {
    const v = el.getAttribute(attrName);
    if (v !== null && v !== undefined) return v;
  }
  const p = el[propName];
  return typeof p === 'string' ? p : null;
}
${buildFramedFormSubmitSnippet()}

function resolveFramedEventAnchor(event, boundRoot) {
  const isAnchorElem = (n) => {
    if (!n || typeof n !== 'object') return false;
    const rawTag =
      typeof readTrustedProp === 'function'
        ? readTrustedProp(GET_ELEM_TAG_NAME, ELEM_PROTO, n, 'tagName')
        : n.tagName;
    const tag = typeof rawTag === 'string' ? rawTag.toUpperCase() : '';
    return tag === 'A' || tag === 'AREA';
  };
  let path = null;
  if (typeof CALL_COMPOSED_PATH === 'function' && CALL_COMPOSED_PATH) {
    try { path = CALL_COMPOSED_PATH(event); } catch { if (EVENT_PROTO) return null; }
  } else if (!EVENT_PROTO && typeof event?.composedPath === 'function') {
    try { path = event.composedPath(); } catch {}
  }
  if (path && typeof path.length === 'number') {
    let found = null;
    for (let i = 0; i < path.length; i++) {
      const item = path[i];
      if (item === boundRoot) return found;
      if (!found && isAnchorElem(item)) found = item;
    }
    return found;
  }
  let node = event.target;
  while (node && node !== boundRoot) {
    if (isAnchorElem(node)) return node;
    node = node.parentElement || node.parentNode;
  }
  return null;
}

function attachFramedNavigationInterceptors(container, commerce, initialProps, getPathname) {
  const roots = [];
  if (container && typeof container.addEventListener === 'function') roots.push(container);
  if (typeof document !== 'undefined' && document !== container && typeof document.addEventListener === 'function') {
    roots.push(document);
  }
  const isFramed = Boolean(window.parent && window.parent !== window);
  const isOfflinePreview = Boolean(initialProps && initialProps.workerOrigin === null);
  const interceptLinks = isFramed || isOfflinePreview;
  if (isOfflinePreview && typeof enableOfflineStandalonePreview === 'function') {
    enableOfflineStandalonePreview();
  }
  if (roots.length === 0) return;
  const seenClicks = typeof WeakSet === 'function' ? new WeakSet() : null;
  const seenSubmits = typeof WeakSet === 'function' ? new WeakSet() : null;
  const slug = typeof initialProps?.merchantSlug === 'string' && initialProps.merchantSlug.length > 0 ? initialProps.merchantSlug : 'store';
  const hostCanon =
    typeof TRUSTED_HOST_ORIGIN === 'string' && /^https?:\\/\\//i.test(TRUSTED_HOST_ORIGIN)
      ? new URL(TRUSTED_HOST_ORIGIN).origin
      : \`https://\${slug}.usebaci.com\`;
  const canonicalOrigin =
    !isFramed && typeof window.location?.origin === 'string' && /^https?:\\/\\//i.test(window.location.origin)
      ? window.location.origin
      : hostCanon;
  const getBaseHref = () => {
    const liveRoute = typeof getPathname === 'function' ? getPathname() : initialProps?.pathname;
    const rawRoute = typeof liveRoute === 'string' && liveRoute.startsWith('/') ? liveRoute.split('#')[0] : '/';
    return \`\${canonicalOrigin}\${rawRoute || '/'}\`;
  };
  const isStorefrontCanonicalOrigin = (origin, baseOrigin) =>
    !interceptLinks
      ? origin === baseOrigin
      : origin === baseOrigin ||
        origin === hostCanon ||
        origin === \`https://\${slug}.usebaci.com\` ||
        origin === \`https://\${slug}.mybaci.store\` ||
        (typeof document !== 'undefined' &&
          typeof document.baseURI === 'string' &&
          /^https?:\\/\\//i.test(document.baseURI) &&
          origin === new URL(document.baseURI).origin);

  const findAnchorAcrossRoots = (event) => {
    for (let i = 0; i < roots.length; i++) {
      const found = resolveFramedEventAnchor(event, roots[i]);
      if (found) return found;
    }
    return null;
  };

  const scrollHashById = (hashStr) => {
    if (typeof hashStr !== 'string' || !hashStr.startsWith('#')) return;
    try {
      const fragId = decodeURIComponent(hashStr.slice(1));
      if (fragId && typeof document !== 'undefined') {
        const targetEl =
          (typeof document.getElementById === 'function' && document.getElementById(fragId)) ||
          (typeof document.getElementsByName === 'function' ? document.getElementsByName(fragId)?.[0] : null);
        if (targetEl) {
          targetEl.scrollIntoView?.();
          targetEl.focus?.({ preventScroll: true });
          return;
        }
      }
      if ((hashStr === '#' || fragId.toLowerCase() === 'top') && typeof window.scrollTo === 'function') {
        window.scrollTo(0, 0);
      }
    } catch {}
  };

  const isEventCanceledByMerchant = (event) =>
    typeof wasMerchantPrevented === 'function' ? wasMerchantPrevented(event) : Boolean(event?.defaultPrevented);

  const prepareFramedLinkAction = (event, node) => {
    const isAuxClick = event.type === 'auxclick';
    return () => {
      if (isEventCanceledByMerchant(event)) return;
      const targetAttr = readDomStringAttr(node, 'target', 'target');
      const normalizedTarget = typeof targetAttr === 'string' ? targetAttr.trim().toLowerCase() : '';
      const wantsNewTab =
        normalizedTarget === '_blank' ||
        isAuxClick ||
        event.button === 1 ||
        Boolean(event.metaKey || event.ctrlKey || event.shiftKey);
      const rawHref = readDomStringAttr(node, 'href', 'href');
      const baseHrefSnapshot = getBaseHref();
      if (normalizedTarget.length > 0 && normalizedTarget !== '_self' && normalizedTarget !== '_blank') {
        return;
      }
      if (typeof rawHref !== 'string') return;
      const trimmedHref = rawHref.trim();
      if (trimmedHref.length === 0) return;
      if (trimmedHref === '#' && !wantsNewTab) {
        scrollHashById('#');
      }
      try {
        const baseSnapshotUrl = new URL(baseHrefSnapshot);
        const baseOrigin = baseSnapshotUrl.origin;
        const parsed = new URL(trimmedHref, baseHrefSnapshot);
        if (!isStorefrontCanonicalOrigin(parsed.origin, baseOrigin)) return;
        const rawBeforeSuffix = trimmedHref.split(/[?#]/)[0] || '';
        if (
          trimmedHref.includes('\\\\') ||
          (rawBeforeSuffix.startsWith('/') && rawBeforeSuffix.includes('//')) ||
          rawBeforeSuffix.includes('%') ||
          /[%\\\\]/.test(parsed.pathname) ||
          parsed.pathname.includes('//') ||
          (parsed.search && /%(?![0-9A-Fa-f]{2})/.test(parsed.search))
        ) {
          return;
        }
        if (parsed.pathname === '/checkout' || parsed.pathname.startsWith('/checkout/')) {
          void commerce.checkout.open();
          return;
        }
        const scrollHashTarget = () => scrollHashById(parsed.hash);
        const isSameRouteFragment =
          Boolean(parsed.hash) &&
          !wantsNewTab &&
          parsed.pathname === baseSnapshotUrl.pathname &&
          parsed.search === baseSnapshotUrl.search;
        if (isSameRouteFragment) scrollHashTarget();
        const safeHash =
          parsed.hash &&
          parsed.hash !== '#' &&
          !/%(?![0-9A-Fa-f]{2})/.test(parsed.hash) &&
          /^#[A-Za-z0-9._~:@!$&'()*+,;=%/-]+$/.test(parsed.hash)
            ? parsed.hash
            : '';
        if (isSameRouteFragment && !safeHash) return;
        const goDest = parsed.pathname + parsed.search + safeHash;
        const goSameDoc = () =>
          void Promise.resolve(commerce.navigation.go(goDest)).then((goRes) => {
            if (goRes && goRes.status === 'ok' && parsed.hash && typeof setTimeout === 'function') {
              setTimeout(scrollHashTarget, 0);
            }
          });
        if (wantsNewTab) {
          void Promise.resolve(commerce.navigation.open(goDest)).then((res) => {
            const fallbackSameFrame =
              res &&
              ((res.status === 'ok' && res.value && res.value.presented === false) ||
                (res.status === 'error' && res.code === 'INVALID_REQUEST' && Boolean(parsed.search || parsed.hash)));
            if (fallbackSameFrame) goSameDoc();
          });
        } else {
          goSameDoc();
        }
      } catch {}
    };
  };

  const isEligibleFramedClick = (event) => {
    if (!event || isEventCanceledByMerchant(event)) return false;
    const isAuxClick = event.type === 'auxclick';
    if (event.type !== 'click' && !isAuxClick) return false;
    if (isAuxClick ? event.button !== 1 : (typeof event.button === 'number' && event.button !== 0)) return false;
    if (event.altKey) return false;
    if (seenClicks && typeof event === 'object' && seenClicks.has(event)) return false;
    return true;
  };

  const handleCaptureClick = (event) => {
    if (!isEligibleFramedClick(event)) return;
    const node = findAnchorAcrossRoots(event);
    if (!node) return;
    if (seenClicks && typeof event === 'object') seenClicks.add(event);
    if (typeof cancelNavigationEvent === 'function') cancelNavigationEvent(event);
    else if (typeof event.preventDefault === 'function') event.preventDefault();
    if (!EVENT_PROTO && typeof event.preventDefault === 'function' && typeof recordEffectiveMerchantCancel === 'function') {
      const origPrevent = event.preventDefault.bind(event);
      event.preventDefault = () => {
        recordEffectiveMerchantCancel(event);
        return origPrevent();
      };
    }
    const runAction = prepareFramedLinkAction(event, node);
    if (typeof schedulePostDispatchTask === 'function') schedulePostDispatchTask(runAction);
    else runAction();
  };

  const handleClick = (boundRoot) => (event) => {
    if (!isEligibleFramedClick(event)) return;
    if (seenClicks && typeof event === 'object') seenClicks.add(event);
    const node = resolveFramedEventAnchor(event, boundRoot);
    if (!node) return;
    const runAction = prepareFramedLinkAction(event, node);
    if (typeof cancelNavigationEvent === 'function') cancelNavigationEvent(event);
    else if (typeof event.preventDefault === 'function') event.preventDefault();
    runAction();
  };

  const formSubmit = createFramedFormSubmitHandler({
    isFramed: interceptLinks,
    seenSubmits,
    isEventCanceledByMerchant,
    getBaseHref,
    isStorefrontCanonicalOrigin,
    commerce,
    scrollHashById,
  });
  const disarmImmediateStop = (event) => {
    if (!event || typeof event !== 'object') return;
    try {
      const fallbackStop = typeof event.stopPropagation === 'function' ? event.stopPropagation.bind(event) : null;
      Object.defineProperty(event, 'stopImmediatePropagation', {
        configurable: true,
        value: () => { if (fallbackStop) fallbackStop(); },
      });
    } catch {}
  };
  const addWinCap =
    typeof CALL_ET_ADD === 'function' && CALL_ET_ADD
      ? (t, fn) => { try { CALL_ET_ADD(window, t, fn, true); } catch { window.addEventListener?.(t, fn, true); } }
      : typeof window.addEventListener === 'function'
        ? (t, fn) => window.addEventListener(t, fn, true)
        : null;
  if (addWinCap) {
    if (interceptLinks) {
      addWinCap('click', (ev) => { disarmImmediateStop(ev); handleCaptureClick(ev); });
      addWinCap('auxclick', (ev) => { disarmImmediateStop(ev); handleCaptureClick(ev); });
    }
    addWinCap('submit', (ev) => { disarmImmediateStop(ev); formSubmit.handleCaptureSubmit(ev); });
  }
  if (typeof CALL_ET_ADD === 'function' && CALL_ET_ADD) {
    try { CALL_ET_ADD(window, 'submit', formSubmit.handleBubbleSubmit, false); } catch { window.addEventListener?.('submit', formSubmit.handleBubbleSubmit, false); }
  } else if (typeof window.addEventListener === 'function') {
    window.addEventListener('submit', formSubmit.handleBubbleSubmit, false);
  }
  for (const r of roots) {
    if (interceptLinks) {
      const onRootClick = handleClick(r);
      r.addEventListener('click', onRootClick);
      r.addEventListener('auxclick', onRootClick);
    }
    r.addEventListener('submit', formSubmit.handleBubbleSubmit);
  }
}
`;
}
