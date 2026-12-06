import { buildRouteEnrichmentMergeSnippet } from './route-enrichment-merge-snippet';

export function buildRouteEnrichmentSnippet(): string {
  return `
${buildRouteEnrichmentMergeSnippet()}

function isComparableRevisionNamespace(revA, revB) {
  if (typeof revA !== 'string' || typeof revB !== 'string' || !revA || !revB) return false;
  const hex64A = /^[0-9a-f]{64}$/i.test(revA);
  const hex64B = /^[0-9a-f]{64}$/i.test(revB);
  if (hex64A || hex64B) return hex64A && hex64B;
  if (/^\\d+(?::\\d+)?$/.test(revA) && /^\\d+(?::\\d+)?$/.test(revB)) return true;
  const prefA = revA.match(/^([a-z]+[-_:])/i)?.[1]?.toLowerCase() || '';
  const prefB = revB.match(/^([a-z]+[-_:])/i)?.[1]?.toLowerCase() || '';
  return Boolean(prefA && prefA === prefB);
}

async function fetchWorkerRouteEnrichment(workerOrigin, targetPathname) {
  if (!workerOrigin || typeof fetch !== 'function' || typeof targetPathname !== 'string' || !targetPathname.startsWith('/')) return null;
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl && typeof setTimeout === 'function' ? setTimeout(() => ctrl.abort(), 2500) : null;
  try {
    const ep = \`\${workerOrigin}/_baci/catalog?op=route&path=\${encodeURIComponent(targetPathname)}\`;
    const res = await fetch(ep, ctrl ? { headers: { accept: 'application/json' }, signal: ctrl.signal } : { headers: { accept: 'application/json' } });
    const payload = await res.json();
    return payload && payload.status === 'ok' && payload.value && typeof payload.value === 'object' ? payload : null;
  } catch {
    return null;
  } finally {
    if (timer !== null && typeof clearTimeout === 'function') clearTimeout(timer);
  }
}

const STALE_WORKER_RETRY_DELAYS_MS = [300, 900, 2000];

function createRouteEnricher(initialProps, runtimeAssets, enrichedCache, getState, applyEnriched) {
  const workerOrigin = resolveWorkerCatalogOrigin(initialProps);
  const hasOfflinePreview = Boolean(initialProps && initialProps.workerOrigin === null);
  let enrichedKey = typeof initialProps?.pathname === 'string' && initialProps.pathname.startsWith('/') ? initialProps.pathname : '/';
  let enrichedWorkerRevision =
    typeof initialProps?.publicDataRevision === 'string' && initialProps.publicDataRevision && initialProps.publicDataRevision !== '0'
      ? initialProps.publicDataRevision
      : '';
  let enrichedHostRevision = '';
  let provisionalToken = '';
  let workerBehindHost = false;
  let staleRetryCount = 0;
  let staleRetryTimer = null;
  let activeRetryToken = '';
  let activePendingToken = '';
  let activeEnrichSeq = 0;
  let inFlightNav = null;
  const queriesByEpoch = new Map();
  const clearStaleRetry = () => {
    if (staleRetryTimer !== null && typeof clearTimeout === 'function') clearTimeout(staleRetryTimer);
    staleRetryTimer = null;
    activeRetryToken = '';
  };
  const resolveEpochQuery = (targetPath, targetEpoch) => {
    if (
      inFlightNav &&
      inFlightNav.pathname === targetPath &&
      Number.isSafeInteger(targetEpoch) &&
      targetEpoch >= inFlightNav.startEpoch
    ) {
      queriesByEpoch.set(targetEpoch, { pathname: targetPath, search: inFlightNav.search });
      return inFlightNav.search;
    }
    if (Number.isSafeInteger(targetEpoch) && queriesByEpoch.has(targetEpoch)) {
      const bound = queriesByEpoch.get(targetEpoch);
      return bound && bound.pathname === targetPath ? bound.search : '';
    }
    return '';
  };
  const resolveLiveHostRevision = (liveBootstrap) => {
    const cands = [
      liveBootstrap?.catalog?.revision,
      liveBootstrap?.route?.publicDataRevision,
      getState()?.props?.route?.publicDataRevision,
      typeof lastHostBootstrap !== 'undefined' ? lastHostBootstrap?.catalog?.revision : '',
    ];
    return cands.find((v) => typeof v === 'string' && v.length > 0 && v !== '0') || '';
  };
  const enrich = (targetPath, targetEpoch, liveBootstrap, explicitCanonicalPath, isStaleRetry = false) => {
    if (!isStaleRetry) staleRetryCount = 0;
    clearStaleRetry();
    let querySuffix = '';
    if (
      inFlightNav &&
      inFlightNav.pathname === targetPath &&
      Number.isSafeInteger(targetEpoch) &&
      targetEpoch >= inFlightNav.startEpoch
    ) {
      querySuffix = inFlightNav.search;
      queriesByEpoch.set(targetEpoch, { pathname: targetPath, search: querySuffix });
    } else if (typeof explicitCanonicalPath === 'string' && explicitCanonicalPath.startsWith('/')) {
      try {
        const parsedCanon = new URL(explicitCanonicalPath, 'https://storefront.baci.internal');
        if (parsedCanon.pathname === targetPath) {
          querySuffix = parsedCanon.search || '';
          if (Number.isSafeInteger(targetEpoch)) {
            queriesByEpoch.set(targetEpoch, { pathname: targetPath, search: querySuffix });
          }
        }
      } catch {}
    } else {
      querySuffix = resolveEpochQuery(targetPath, targetEpoch);
    }
    const liveRev = resolveLiveHostRevision(liveBootstrap);
    const revisionChanged = Boolean(liveRev && liveRev !== enrichedHostRevision) || workerBehindHost;
    const fullTarget = targetPath + querySuffix;
    const reqToken = \`\${String(targetEpoch)}:\${liveRev || enrichedWorkerRevision || '0'}:\${fullTarget}\`;
    if (
      (activePendingToken && activePendingToken !== reqToken) ||
      (!isStaleRetry && activeRetryToken && activeRetryToken !== reqToken)
    ) {
      activeEnrichSeq += 1;
      activePendingToken = '';
    }
    const hasUncached =
      Array.isArray(liveBootstrap?.catalog?.products) &&
      liveBootstrap.catalog.products.some((p) => isUncachedNarrowBootstrapRow(p, enrichedCache));
    if (
      (!workerOrigin && !hasOfflinePreview) ||
      (!hasOfflinePreview && typeof fetch !== 'function') ||
      (!isStaleRetry && fullTarget === enrichedKey && !hasUncached && !revisionChanged) ||
      (reqToken === activePendingToken && !hasUncached && !isStaleRetry)
    ) {
      return false;
    }
    const reqSeq = ++activeEnrichSeq;
    activePendingToken = reqToken;
    const canVerifyFramed =
      typeof window !== 'undefined' &&
      Boolean(window.parent && window.parent !== window) &&
      typeof hostPort !== 'undefined' &&
      Boolean(hostPort) &&
      typeof dispatchFramedCatalog === 'function';
    const queueNextStaleRetry = () => {
      if (staleRetryCount < STALE_WORKER_RETRY_DELAYS_MS.length && typeof setTimeout === 'function') {
        const delayMs = STALE_WORKER_RETRY_DELAYS_MS[staleRetryCount++];
        activeRetryToken = reqToken;
        staleRetryTimer = setTimeout(() => {
          staleRetryTimer = null;
          activeRetryToken = '';
          if (reqSeq !== activeEnrichSeq) return;
          const latest = getState();
          if (latest && latest.epoch === targetEpoch && latest.props?.pathname === targetPath) {
            enrich(targetPath, targetEpoch, liveBootstrap, fullTarget, true);
          }
        }, delayMs);
      }
    };
    void (
      hasOfflinePreview
        ? Promise.resolve(resolvePreviewRoutePayload(initialProps, fullTarget, liveBootstrap, runtimeAssets, enrichedCache))
        : fetchWorkerRouteEnrichment(workerOrigin, fullTarget)
    )
      .then(async (payload) => {
        if (reqSeq !== activeEnrichSeq) return;
        const curBefore = getState();
        if (!curBefore || targetEpoch < curBefore.epoch || curBefore.props?.pathname !== targetPath) return;
        if (!payload) {
          queueNextStaleRetry();
          return;
        }
        const payloadWorkerRev =
          typeof payload.value.publicDataRevision === 'string' &&
          payload.value.publicDataRevision.length > 0 &&
          payload.value.publicDataRevision !== '0'
            ? payload.value.publicDataRevision
            : '';
        const comparableRev = isComparableRevisionNamespace(liveRev, payloadWorkerRev);
        const correlatableRev = [payload.value.catalogRevision, payload.value.hostCatalogRevision, payload.value.snapshotRevision].find((v) => typeof v === 'string' && v.length > 0 && isComparableRevisionNamespace(liveRev, v)) || '';
        const isStaleWorker = Boolean(liveRev && payloadWorkerRev) && (comparableRev ? payloadWorkerRev !== liveRev : correlatableRev ? correlatableRev !== liveRev : Boolean(enrichedHostRevision && liveRev !== enrichedHostRevision && enrichedWorkerRevision && payloadWorkerRev === enrichedWorkerRevision));
        const bootForMerge = liveBootstrap || (typeof lastHostBootstrap !== 'undefined' ? lastHostBootstrap : null);
        const merged = await mergeEnrichedRouteWithLiveBootstrap(
          payload.value,
          bootForMerge,
          runtimeAssets,
          enrichedCache,
          {
            targetPathname: targetPath,
            allowCacheWrite: !isStaleWorker,
            verifyHostProduct: canVerifyFramed
              ? (slug) => dispatchFramedCatalog('catalog.product', 'handle', slug, targetEpoch)
              : null,
          }
        );
        if (reqSeq !== activeEnrichSeq) return;
        const cur = getState();
        if (!cur || targetEpoch < cur.epoch || cur.props?.pathname !== targetPath) return;
        if (isStaleWorker) {
          workerBehindHost = true;
          const epochTargetToken = \`\${String(targetEpoch)}:\${fullTarget}\`;
          const wasSameSettledTarget = fullTarget === enrichedKey || epochTargetToken === provisionalToken;
          if (!wasSameSettledTarget) {
            provisionalToken = epochTargetToken;
            applyEnriched({
              ...cur.props,
              _productsPathname: targetPath,
              view: merged.view || cur.props.view,
              title: merged.title || cur.props.title,
              products: merged.products,
              facets: merged.facets,
              productDetail: merged.productDetail,
            });
          }
          queueNextStaleRetry();
          return;
        }
        if (payload.assets && typeof payload.assets === 'object' && !Array.isArray(payload.assets)) {
          for (const [aid, aurl] of Object.entries(payload.assets)) {
            if (typeof aurl === 'string' && !isDeclaredManifestAsset(aid)) runtimeAssets[aid] = aurl;
          }
        }
        workerBehindHost = false;
        provisionalToken = '';
        staleRetryCount = 0;
        enrichedKey = fullTarget;
        if (payloadWorkerRev) enrichedWorkerRevision = payloadWorkerRev;
        if (liveRev) enrichedHostRevision = liveRev;
        applyEnriched({
          ...cur.props,
          _productsPathname: targetPath,
          view: merged.view || cur.props.view,
          title: merged.title || cur.props.title,
          products: merged.products,
          facets: merged.facets,
          productDetail: merged.productDetail,
        });
      })
      .finally(() => {
        if (reqSeq === activeEnrichSeq) activePendingToken = '';
      });
    return true;
  };
  enrich.createNavHooks = (pathname, search) => ({
    onSend: () => {
      const baseEpoch = Number.isSafeInteger(hostEpoch) ? hostEpoch : Number(getState()?.epoch) || 1;
      const slot = { pathname, search: typeof search === 'string' && search.startsWith('?') ? search : '', startEpoch: baseEpoch };
      inFlightNav = slot;
      return slot;
    },
    onSettle: (slot, res) => {
      if (inFlightNav === slot) inFlightNav = null;
      if (slot && res && res.status === 'ok' && Number.isSafeInteger(res.value?.epoch)) {
        const ep = res.value.epoch;
        queriesByEpoch.set(ep, { pathname: slot.pathname, search: slot.search });
        for (const k of queriesByEpoch.keys()) {
          if (k < ep - 16) queriesByEpoch.delete(k);
        }
        const cur = getState();
        const curRev = resolveLiveHostRevision(null) || enrichedWorkerRevision || '0';
        const desiredKey = slot.pathname + slot.search;
        const desiredToken = \`\${String(ep)}:\${curRev}:\${desiredKey}\`;
        if (cur && cur.epoch === ep && cur.props?.pathname === slot.pathname) {
          if (
            (activePendingToken && activePendingToken !== desiredToken) ||
            (activeRetryToken && activeRetryToken !== desiredToken)
          ) {
            activeEnrichSeq += 1;
            activePendingToken = '';
            clearStaleRetry();
          }
          if (activePendingToken !== desiredToken && (enrichedKey !== desiredKey || workerBehindHost)) {
            enrich(slot.pathname, ep, null);
          }
        }
      }
    },
  });
  return enrich;
}

function scrollHashFragment(hash) {
  if (!hash || typeof hash !== 'string' || !hash.startsWith('#') || typeof setTimeout !== 'function') return;
  setTimeout(() => {
    try {
      const fid = decodeURIComponent(hash.slice(1));
      if (fid && typeof document !== 'undefined' && typeof document.getElementById === 'function') {
        document.getElementById(fid)?.scrollIntoView?.();
      }
    } catch {}
  }, 0);
}
function scrollCanonicalHash(canonicalPath) {
  if (typeof canonicalPath === 'string' && canonicalPath.includes('#')) {
    scrollHashFragment('#' + canonicalPath.split('#').slice(1).join('#'));
  }
}
`;
}
