import {
  isMetadataBlockingBotUserAgent,
  OGABASSEY_CACHEABLE_CATEGORY_SEGMENTS,
} from './bot-cache-policy.mjs';

// Price-bearing HTML must not outlive the product data refresh window.
// No SWR, no shared browser caching and no merging of variant URLs.
const FRESH_SECONDS = 300;
const MAX_BYTES = 1024 * 1024;
export const VARIANT_CACHE_PREFIX = '/.baci-variant/';
// Additional canonical PDP categories from /sitemap/products.xml (2026-12-17).
// These use the validated Cache API path only. The general HTML zone rules
// and query-free bot policy have their own eligibility criteria.
const VARIANT_CATEGORIES = new Set([
  ...OGABASSEY_CACHEABLE_CATEGORY_SEGMENTS,
  'action-cameras',
  'camera-accessories',
  'cameras',
  'drones',
  'gimbals',
  'headphones',
  'instant-cameras',
  'instant-film',
  'lenses',
  'lithium-batteries',
  'memory-cards',
  'microphones',
  'monitors-transmitters',
  'portable-power-stations',
  'portable-speakers',
  'security-cameras',
  'tripod-stands',
  'vlogging-cameras',
]);
const QUERY =
  /^\?variantId=([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/;
const BYPASS = [
  'cookie',
  'authorization',
  'x-supabase-auth-token',
  'rsc',
  'next-url',
  'next-action',
  'next-router-prefetch',
  'next-router-state-tree',
  'next-router-segment-prefetch',
  'range',
  'if-range',
  'if-modified-since',
  'if-none-match',
  'purpose',
  'sec-purpose',
  'x-middleware-prefetch',
  'x-prerender-revalidate',
  'x-vercel-protection-bypass',
];
const SAFE_VARY = new Set([
  'accept-encoding',
  'rsc',
  'next-url',
  'next-router-prefetch',
  'next-router-state-tree',
  'next-router-segment-prefetch',
]);

function candidate(request, url) {
  const id = QUERY.exec(url.search)?.[1];
  if (!id || request.method !== 'GET' || url.origin !== 'https://ogabassey.com')
    return null;
  const [, category, slug, extra] = url.pathname.split('/');
  if (
    extra !== undefined ||
    !slug ||
    slug.length > 160 ||
    !VARIANT_CATEGORIES.has(category) ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
  )
    return null;
  const h = request.headers;
  if (
    BYPASS.some((name) => h.has(name)) ||
    /no-cache|no-store|max-age=0/i.test(h.get('cache-control') || '')
  )
    return null;
  const agent = h.get('user-agent') || '';
  const bucket = isMetadataBlockingBotUserAgent(agent)
    ? 'blocking'
    : 'streaming';
  const accept = h.get('accept')?.toLowerCase().trim() || '';
  if (
    (!accept.includes('text/html') &&
      !(bucket === 'blocking' && accept === '*/*')) ||
    /text\/(x-component|markdown)|application\/json/.test(accept)
  )
    return null;
  const dest = h.get('sec-fetch-dest');
  if (dest && dest !== 'document') return null;
  return { id, slug, category, bucket, agent };
}

function eligibleResponse(response) {
  const h = response.headers;
  if (
    response.status !== 200 ||
    !response.body ||
    !/^text\/html(?:;|$)/i.test(h.get('content-type') || '') ||
    h.has('set-cookie') ||
    h.has('location') ||
    h.has('content-range') ||
    h.has('x-middleware-redirect') ||
    h.has('www-authenticate') ||
    /nonce-/i.test(h.get('content-security-policy') || '') ||
    Number(h.get('content-length')) > MAX_BYTES
  )
    return false;
  return (
    !h.has('vary') ||
    h
      .get('vary')
      .toLowerCase()
      .split(',')
      .every((key) => SAFE_VARY.has(key.trim()))
  );
}

// A URL elsewhere in an anchor or Flight payload says nothing about which
// SKU the ProductGroup actually advertises. Match the offer in the same row.
function matchesGroup(group, canonical, id) {
  if (group.url !== canonical || !Array.isArray(group.hasVariant)) return false;
  const variantUrl = `${canonical}?variantId=${id}`;
  const matches = group.hasVariant.filter((row) => row?.url === variantUrl);
  if (matches.length !== 1 || matches[0]['@type'] !== 'Product') return false;
  const offer = matches[0].offers;
  return (
    offer?.['@type'] === 'Offer' &&
    offer.url === variantUrl &&
    Number.isFinite(offer.price) &&
    offer.price >= 0
  );
}

// A streamed error or an unknown SKU can still return HTTP 200. Require the
// resolver's positive marker, original canonical and a completed HTML document.
async function validDocument(bytes, id, canonical) {
  let marked = false;
  let canonicals = 0;
  let groups = 0;
  let matchingOffer = false;
  let script = '';
  let canonicalMatch = false;
  let redirected = false;
  const parser = new globalThis.HTMLRewriter()
    .on('meta[name="robots"]', {
      element(el) {
        if (
          el.getAttribute('data-baci-variant') === id &&
          el.getAttribute('content') === 'noindex, follow'
        )
          marked = true;
      },
    })
    .on('link[rel="canonical"]', {
      element(el) {
        canonicals++;
        canonicalMatch = el.getAttribute('href') === canonical;
      },
    })
    .on('script[type="application/ld+json"]', {
      element(el) {
        script = '';
        el.onEndTag(() => {
          const group = JSON.parse(script);
          if (group?.['@type'] === 'ProductGroup') {
            groups++;
            matchingOffer = matchesGroup(group, canonical, id);
          }
        });
      },
      text(chunk) {
        script += chunk.text;
      },
    })
    .on('meta[http-equiv]', {
      element(el) {
        if (el.getAttribute('http-equiv')?.toLowerCase() === 'refresh')
          redirected = true;
      },
    });
  await parser
    .transform(
      new Response(bytes, {
        headers: { 'content-type': 'text/html;charset=utf-8' },
      })
    )
    .arrayBuffer();
  const text = new TextDecoder().decode(bytes);
  return (
    marked &&
    canonicals === 1 &&
    canonicalMatch &&
    !redirected &&
    groups === 1 &&
    matchingOffer &&
    /<\/html>\s*$/i.test(text) &&
    !/NEXT_REDIRECT;|NEXT_HTTP_ERROR_FALLBACK;|<!--\$!-->|\$RX\("/.test(text)
  );
}

async function storeValidated(cache, key, response, id, canonical, started) {
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      void reader.cancel().catch(() => undefined);
      return;
    }
    chunks.push(value);
  }
  const bytes = await new Blob(chunks).arrayBuffer();
  if (!(await validDocument(bytes, id, canonical))) return;
  const ttl = FRESH_SECONDS - Math.ceil((Date.now() - started) / 1000);
  if (ttl <= 0) return;
  // Cache only the explicitly approved anonymous representation. Never replay
  // origin cookies, trace IDs or request headers, or re-encode compressed data.
  const headers = new Headers();
  for (const name of [
    'content-type',
    'content-language',
    'link',
    'content-security-policy',
    'strict-transport-security',
    'permissions-policy',
    'referrer-policy',
    'x-frame-options',
    'cross-origin-opener-policy',
    'cross-origin-resource-policy',
    'x-content-type-options',
    'x-robots-tag',
    'vary',
  ]) {
    if (response.headers.has(name))
      headers.set(name, response.headers.get(name));
  }
  headers.set('cache-control', `public, max-age=${ttl}`);
  headers.set('x-baci-expires', String(started + FRESH_SECONDS * 1000));
  await cache.put(key, new Response(bytes, { headers }));
}

async function lookup(url, selection) {
  const cache = globalThis.caches.default;
  // Written BEFORE origin fetch so a purge racing an old fill invalidates
  // that fill too. Each PoP may mint its own generation. No global KV reads.
  const marker = `${url.origin + VARIANT_CACHE_PREFIX}v1/${selection.slug}`;
  const current = await cache.match(marker);
  let generation = current?.headers.get('x-baci-generation');
  if (current) await current.body?.cancel();
  if (!generation) {
    generation = crypto.randomUUID();
    await cache.put(
      marker,
      new Response('1', {
        headers: {
          'cache-control': 'public, max-age=1800',
          'x-baci-generation': generation,
        },
      })
    );
  }
  const key = [
    marker,
    generation,
    selection.category,
    selection.bucket,
    selection.id,
  ].join('/');
  const hit = await cache.match(key);
  if (!hit) return { cache, key };
  // Bound the extra edge age even if a zone rule extends the HTTP TTL.
  if (!(Number(hit.headers.get('x-baci-expires')) > Date.now())) {
    await hit.body?.cancel();
    return { cache, key };
  }
  const headers = new Headers(hit.headers);
  headers.delete('x-baci-expires');
  headers.delete('age');
  headers.set('cache-control', 'private, no-store, max-age=0, must-revalidate');
  headers.set('x-baci-variant-cache', 'HIT');
  return { response: new Response(hit.body, { headers }) };
}

export async function handleVariant(request, url, ctx, fetchImpl) {
  const selection = candidate(request, url);
  if (!selection || !ctx) return null;
  const entry = await lookup(url, selection).catch(() => null);
  if (!entry) return null;
  if (entry.response) return entry.response;
  // Only a document request is reconstructed. No client-supplied routing,
  // preview or personalization headers enter a shared representation.
  const clean = new Request(url.toString(), {
    headers: { accept: 'text/html', 'user-agent': selection.agent },
    redirect: 'manual',
  });
  const started = Date.now();
  const response = await fetchImpl(clean, {
    cf: { cacheEverything: false, cacheTtl: -1 },
    redirect: 'manual',
  });
  if (!eligibleResponse(response)) return response;
  ctx.waitUntil(
    storeValidated(
      entry.cache,
      entry.key,
      response.clone(),
      selection.id,
      url.origin + url.pathname,
      started
    ).catch(() => undefined)
  );
  const headers = new Headers(response.headers);
  headers.delete('cdn-cache-control');
  headers.set('cache-control', 'private, no-store, max-age=0, must-revalidate');
  headers.set('x-baci-variant-cache', 'MISS');
  return new Response(response.body, { headers });
}
