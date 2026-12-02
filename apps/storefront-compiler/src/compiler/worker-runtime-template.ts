import type { WorkerStorefrontManifest } from '../schemas/worker-manifest';
import { buildBoundedCatalogJsonSnippet } from './bounded-json-snippet';
import { buildClientHydrationEntrySource } from './client-hydration-template';
import { buildContentSecurityPolicyHeader } from './csp-header';
import { buildFrameErrorAsset } from './frame-error-script-snippet';
import { buildDeclaredRouteMatcherSnippet } from './route-matcher-snippet';
import { buildWorkerCatalogBridgeSnippet } from './worker-catalog-bridge';
import { buildWorkerIntrinsicsSnippet } from './worker-intrinsics-snippet';

export { buildClientHydrationEntrySource, buildContentSecurityPolicyHeader };

export function buildWorkerSsrEntrySource(options: {
  manifest: WorkerStorefrontManifest;
  cssAssetPath: string;
  clientAssetPath: string;
  assetsMap?: Readonly<Record<string, string>>;
}): string {
  const { manifest, cssAssetPath, clientAssetPath, assetsMap } = options;
  const entryImportPath = `./${manifest.entry}`;
  const themeTokensJson = JSON.stringify(manifest.themeTokens);
  const declaredRoutesJson = JSON.stringify(manifest.routes);
  const cspHeaderValue = buildContentSecurityPolicyHeader(manifest);
  const frameErrorAsset = buildFrameErrorAsset(manifest);
  const canonicalHostOrigin =
    manifest.hostOrigin ??
    (manifest.mode === 'full-code'
      ? `https://${manifest.merchantSlug}.mybaci.store`
      : `https://${manifest.merchantSlug}.usebaci.com`);
  const assetsMapJson = JSON.stringify(
    assetsMap ??
      Object.fromEntries(
        manifest.assets.map((a) => [a.assetId, `/assets/${a.assetId}`])
      )
  );

  return `
import { CommerceProvider, createCommerceClient } from '@baci/experience-sdk';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server.browser';

${buildWorkerIntrinsicsSnippet()}

let cachedStorefrontApp = null;
async function loadStorefrontApp() {
  if (cachedStorefrontApp) return cachedStorefrontApp;
  const mod = await import(${JSON.stringify(entryImportPath)});
  if (!mod || !mod.default) throw new Error('Missing default export');
  cachedStorefrontApp = mod.default;
  return cachedStorefrontApp;
}

const THEME_TOKENS = ${themeTokensJson};
const DECLARED_ROUTES = ${declaredRoutesJson};
const CSP_HEADER = ${JSON.stringify(cspHeaderValue)};
const TRUSTED_MERCHANT_SLUG = ${JSON.stringify(manifest.merchantSlug)};
const CANONICAL_HOST_ORIGIN = ${JSON.stringify(canonicalHostOrigin)};
const ASSETS_MAP = ${assetsMapJson};
const SSR_COMMERCE = createCommerceClient(async () => ({ status: 'error', code: 'UNSUPPORTED_BROWSER_API', message: 'SSR' }));
const EMPTY_FACETS = { brands: [], conditions: [], totalMatches: 0 };

function escapeHtmlAttr(value) {
  const s = SAFE_STRING(value);
  return SAFE_STR_REPLACE(SAFE_STR_REPLACE(SAFE_STR_REPLACE(SAFE_STR_REPLACE(s, /&/g, '&amp;'), /</g, '&lt;'), />/g, '&gt;'), /"/g, '&quot;');
}

function escapeJsonForScript(value) {
  const s = SAFE_JSON_STRINGIFY(value);
  return SAFE_STR_REPLACE(SAFE_STR_REPLACE(SAFE_STR_REPLACE(s, /</g, '\\\\u003c'), />/g, '\\\\u003e'), /&/g, '\\\\u0026');
}

const ALLOWED_SEARCH_PARAMS = ['brand', 'category', 'categoryId', 'condition', 'limit', 'page', 'q'];

function canonicalizeSearchParams(inputParams) {
  const canonical = new URLSearchParams();
  for (const key of ALLOWED_SEARCH_PARAMS) {
    const value = inputParams.get(key);
    if (value !== null && value !== '') canonical.set(key, value);
  }
  return canonical;
}

${buildDeclaredRouteMatcherSnippet()}

function formatUpstreamRevision(data) {
  const g = data?.generation;
  const a = data?.availabilityGeneration;
  return g != null && a != null ? \`\${g}:\${a}\` : g != null || a != null ? String(g ?? a) : '0';
}

const CATALOG_FETCH_TIMEOUT_MS = 2500;
${buildBoundedCatalogJsonSnippet()}
async function fetchCatalogJson(endpointUrl, kind) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), CATALOG_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(endpointUrl, { signal: ctrl.signal });
    if (!res.ok) return { ok: false, status: res.status };
    const data = await readBoundedCatalogJson(res, MAX_CATALOG_RESPONSE_BYTES);
    if (data === null || !isValidCatalogPayload(data, kind)) return { ok: false, status: 502 };
    return { ok: true, data };
  } catch {
    return { ok: false, status: 502 };
  } finally {
    clearTimeout(timer);
  }
}
${buildWorkerCatalogBridgeSnippet()}
function buildHtmlCspHeader(origin) {
  if (!SAFE_RE_TEST(HTTP_ORIGIN_RE, origin)) return CSP_HEADER;
  const scopedCatalogSource = \`\${origin}/_baci/catalog\`;
  return SAFE_STR_INDEX_OF(CSP_HEADER, scopedCatalogSource) !== -1
    ? CSP_HEADER
    : SAFE_STR_REPLACE(CSP_HEADER, CONNECT_SRC_RE, \`connect-src $1 \${scopedCatalogSource}\`);
}

function buildSafeErrorResponse(method, origin, pathname, startedAt, renderStart) {
  restoreIsolateIntrinsics();
  const now = SAFE_PERF_NOW();
  const rMs = SAFE_MATH_MAX(0, now - renderStart);
  const tMs = SAFE_MATH_MAX(0, now - startedAt);
  const fallbackTitle = 'Storefront Render Error';
  const safeUrlLiteral = escapeJsonForScript(SAFE_STRING(CANONICAL_HOST_ORIGIN + pathname));
  const fallbackLdJson = \`{"@context":"https://schema.org","@type":"WebSite","name":"\${fallbackTitle}","url":\${safeUrlLiteral}}\`;
  const fallbackHtml = \`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>\${fallbackTitle}</title>
  <meta name="robots" content="noindex, nofollow" />
  <link rel="stylesheet" href="${cssAssetPath}" />
  <style>:root{--store-primary:\${escapeHtmlAttr(THEME_TOKENS.primary)};--store-secondary:\${escapeHtmlAttr(THEME_TOKENS.secondary)};--store-accent:\${escapeHtmlAttr(THEME_TOKENS.accent)};--theme-primary:\${escapeHtmlAttr(THEME_TOKENS.primary)};--theme-secondary:\${escapeHtmlAttr(THEME_TOKENS.secondary)};--theme-accent:\${escapeHtmlAttr(THEME_TOKENS.accent)};}</style>
  <script type="application/ld+json">\${fallbackLdJson}</script>
</head>
<body>
  <div id="root"><main class="storefront-shell min-h-screen p-8 max-w-3xl mx-auto"><h1>\${fallbackTitle}</h1><p>Something went wrong while rendering this page.</p></main></div>
  <script type="module" src="${frameErrorAsset.path}"></script>
</body>
</html>\`;
  return new SAFE_RESPONSE(method === 'HEAD' ? null : fallbackHtml, {
    status: 500,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': buildHtmlCspHeader(origin),
      'server-timing': \`ssr;dur=\${SAFE_NUM_TO_FIXED(rMs, 2)},total;dur=\${SAFE_NUM_TO_FIXED(tMs, 2)}\`,
    },
  });
}

export default {
  async fetch(request) {
    const startedAt = SAFE_PERF_NOW();
    let renderStart = startedAt;
    let reqMethod = 'GET';
    let reqOrigin = '';
    let reqPathname = '/';
    try {
      if (!restoreIsolateIntrinsics()) {
        return buildSafeErrorResponse(request.method === 'HEAD' ? 'HEAD' : 'GET', '', '/', startedAt, renderStart);
      }
      reqMethod = request.method;
      const url = new SAFE_URL(request.url);
      reqOrigin = url.origin;
      reqPathname = url.pathname;
      if ((url.pathname === '/_baci/catalog' || url.pathname === '${frameErrorAsset.path}') && reqMethod === 'OPTIONS') {
        return new SAFE_RESPONSE(null, { status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, HEAD, OPTIONS', 'access-control-allow-headers': 'accept', 'cache-control': 'no-store' } });
      }
      if (reqMethod !== 'GET' && reqMethod !== 'HEAD') {
        return new SAFE_RESPONSE('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD', 'content-security-policy': CSP_HEADER } });
      }
      if (url.pathname === '${frameErrorAsset.path}') {
        return new SAFE_RESPONSE(reqMethod === 'HEAD' ? null : ${JSON.stringify(frameErrorAsset.source)}, { status: 200, headers: { 'content-type': 'text/javascript; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=86400, immutable', 'content-security-policy': CSP_HEADER, 'x-robots-tag': 'noindex, nofollow' } });
      }
      if (url.pathname === '/_baci/catalog') {
        try {
          return await handleCatalogBridgeRequest(url, reqMethod);
        } catch {
          return new SAFE_RESPONSE(reqMethod === 'HEAD' ? null : '{"status":"error","code":"SNAPSHOT_STALE","message":"Catalog bridge error"}', { status: 502, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'content-security-policy': CSP_HEADER, 'x-robots-tag': 'noindex, nofollow' } });
        }
      }
      if (url.pathname === '/_baci' || SAFE_STR_STARTS_WITH(url.pathname, '/_baci/')) {
        return new SAFE_RESPONSE('Not Found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'content-security-policy': CSP_HEADER, 'x-robots-tag': 'noindex, nofollow' } });
      }
      const merchantSlug = TRUSTED_MERCHANT_SLUG;
      const matchedRoute = matchDeclaredRoute(url.pathname) || matchCategorizedProductAlias(url.pathname);
      if (matchedRoute && matchedRoute.view === 'bad_request') {
        return new SAFE_RESPONSE('Bad Request', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8', 'content-security-policy': CSP_HEADER, 'x-robots-tag': 'noindex, nofollow' } });
      }
      const routeData = await loadDeclaredRouteCatalog(matchedRoute, url.searchParams);
      const { status, view, title, products, facets, productDetail, publicDataRevision } = routeData;
      const renderProps = { view, pathname: url.pathname, workerOrigin: url.origin, merchantSlug, title, products, facets, productDetail, publicDataRevision };

      renderStart = SAFE_PERF_NOW();
      let appHtml = '';
      if (status === 502) {
        appHtml = \`<main class="storefront-shell min-h-screen p-8 max-w-3xl mx-auto"><h1>\${escapeHtmlAttr(title)}</h1><p>Please try again in a moment.</p></main>\`;
      } else {
        let intrinsicsHealthy = true;
        try {
          const StorefrontApp = await loadStorefrontApp();
          const ssrAssets = collectCatalogAssetUrls(ASSETS_MAP, products, productDetail);
          appHtml = neutralizeExecutableSsrMarkup(
            renderToString(
              createElement(CommerceProvider, { commerce: SSR_COMMERCE, assets: ssrAssets }, createElement(StorefrontApp, renderProps))
            )
          );
        } catch {
          restoreIsolateIntrinsics();
          return buildSafeErrorResponse(reqMethod, reqOrigin, reqPathname, startedAt, renderStart);
        } finally {
          intrinsicsHealthy = restoreIsolateIntrinsics();
        }
        if (!intrinsicsHealthy) {
          return buildSafeErrorResponse(reqMethod, reqOrigin, reqPathname, startedAt, renderStart);
        }
      }
      const renderMs = SAFE_PERF_NOW() - renderStart;
      const pdInStock = productDetail
        ? typeof productDetail.available === 'boolean'
          ? productDetail.available
          : typeof productDetail.inStock === 'boolean'
            ? productDetail.inStock
            : SAFE_ARRAY_IS_ARRAY(productDetail.variants) && SAFE_ARRAY_SOME(productDetail.variants, (v) => (typeof v.available === 'boolean' ? v.available : v.inStock === true))
        : false;
      const jsonLd = status === 200 && view === 'product' && productDetail
        ? { '@context': 'https://schema.org', '@type': 'Product', name: productDetail.name, brand: { '@type': 'Brand', name: productDetail.brand }, offers: { '@type': 'Offer', priceCurrency: productDetail.currency || 'NGN', price: productDetail.priceNgn ?? productDetail.price, availability: pdInStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock' } }
        : { '@context': 'https://schema.org', '@type': view === 'collection' ? 'CollectionPage' : 'WebSite', name: title, url: CANONICAL_HOST_ORIGIN + url.pathname };
      const robotsMeta = status !== 200 ? '<meta name="robots" content="noindex, nofollow" />' : '<meta name="robots" content="index, follow" />';
      const headBootstrap = status >= 500 ? '' : \`\\n  <script id="__BACI_STOREFRONT_STATE__" type="application/json">\${escapeJsonForScript(renderProps)}</script>\\n  <script src="${clientAssetPath}"></script>\`;
      const bodyBootstrap = status >= 500 ? \`\\n  <script type="module" src="${frameErrorAsset.path}"></script>\` : '';

      const html = \`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>\${escapeHtmlAttr(title)}</title>
  \${robotsMeta}
  <link rel="stylesheet" href="${cssAssetPath}" />
  <style>:root{--store-primary:\${escapeHtmlAttr(THEME_TOKENS.primary)};--store-secondary:\${escapeHtmlAttr(THEME_TOKENS.secondary)};--store-accent:\${escapeHtmlAttr(THEME_TOKENS.accent)};--theme-primary:\${escapeHtmlAttr(THEME_TOKENS.primary)};--theme-secondary:\${escapeHtmlAttr(THEME_TOKENS.secondary)};--theme-accent:\${escapeHtmlAttr(THEME_TOKENS.accent)};}</style>
  <script type="application/ld+json">\${escapeJsonForScript(jsonLd)}</script>\${headBootstrap}
</head>
<body>
  <div id="root">\${appHtml}</div>\${bodyBootstrap}
</body>
</html>\`;

      const totalMs = SAFE_PERF_NOW() - startedAt;
      return new SAFE_RESPONSE(reqMethod === 'HEAD' ? null : html, {
        status,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': buildHtmlCspHeader(reqOrigin),
          'server-timing': \`ssr;dur=\${SAFE_NUM_TO_FIXED(renderMs, 2)},total;dur=\${SAFE_NUM_TO_FIXED(totalMs, 2)}\`,
        },
      });
    } catch {
      restoreIsolateIntrinsics();
      return buildSafeErrorResponse(reqMethod === 'HEAD' ? 'HEAD' : 'GET', reqOrigin, reqPathname, startedAt, renderStart);
    }
  },
};
`;
}
