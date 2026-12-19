import {
  allowsPublicHtmlHeaders,
  OGABASSEY_CACHEABLE_CATEGORY_SEGMENTS,
} from './bot-cache-policy.mjs';
import {
  eligibleResponse,
  publicDocument,
  publicResponseHeaders,
  readBoundedBody,
} from './variant-cache.mjs';

const originOptions = {
  cf: { cacheEverything: false, cacheTtl: -1 },
  redirect: 'manual',
};
const indexAge = 120_000;
const pageAge = 300_000;
const maxHeaders = 16384;
const origin = 'https://ogabassey.com';

function validIndex(index, category) {
  const age = Date.now() - index?.generatedAt;
  return (
    index?.version === 1 &&
    index.category === category &&
    Number.isSafeInteger(index.generatedAt) &&
    age >= -5000 &&
    age < indexAge &&
    typeof index.revision === 'string' &&
    /^[1-9]\d{0,19}$/.test(index.revision) &&
    Array.isArray(index.routes) &&
    index.routes.length > 0 &&
    index.routes.every(
      (route) =>
        typeof route === 'string' &&
        route.length <= 514 &&
        /^[a-z0-9_~-]+-vs-[a-z0-9_~-]+$/.test(route)
    )
  );
}

// A global per-category object amortizes the publication read across PoPs.
// Never create a key for an unapproved pair, even for a negative result.
async function publishedIndex(bucket, category, fetchImpl) {
  const key = `v1/index/${category}`;
  const saved = await bucket.get(key);
  if (saved && saved.size <= 1024 * 1024) {
    const index = await saved.json();
    if (validIndex(index, category)) return index;
  }
  const request = new Request(
    `${origin}/api/storefront/comparison-index?category=${category}`,
    {
      headers: { accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(3500),
    }
  );
  const response = await fetchImpl(request, originOptions);
  if (
    response.status !== 200 ||
    response.headers.has('set-cookie') ||
    !response.headers.get('content-type')?.startsWith('application/json')
  )
    return null;
  const bytes = await readBoundedBody(response);
  if (!bytes) return null;
  const index = JSON.parse(new TextDecoder().decode(bytes));
  if (!validIndex(index, category)) return null;
  await bucket.put(key, bytes, {
    onlyIf: saved ? { etagMatches: saved.etag } : { etagDoesNotMatch: '*' },
  });
  return index;
}

function lifetime(headers, mode) {
  const cdn = headers.get('cdn-cache-control') ?? '';
  const control = headers.get('cache-control') ?? '';
  // Next explicitly marks only anonymous blocking comparison documents.
  // The browser and normal shared caches must keep those responses private.
  if (mode === 'blocking') {
    return headers.get('x-baci-comparison-document') === 'blocking-v1' &&
      cdn === 'private, no-store' &&
      control === 'private, no-store, max-age=0, must-revalidate'
      ? pageAge
      : 0;
  }
  if (
    /private|no-store|no-cache/i.test(`${cdn},${control}`) ||
    headers.has('x-baci-comparison-document')
  )
    return 0;
  const ttl = cdn
    ? /(?:^|,)\s*max-age=(\d+)(?:,|$)/i.exec(cdn)
    : /(?:^|,)\s*s-maxage=(\d+)(?:,|$)/i.exec(control);
  return Math.min(pageAge, Number(ttl?.[1] ?? 0) * 1000);
}

async function canonicalDocument(bytes, canonical) {
  let matches = 0;
  let headings = 0;
  let invalid = false;
  const parser = new globalThis.HTMLRewriter()
    .on('link[rel="canonical"]', {
      element(el) {
        matches++;
        if (el.getAttribute('href') !== canonical) invalid = true;
      },
    })
    .on('h1[data-cwv-lcp-copy="compare"]', {
      element() {
        headings++;
      },
    })
    .on('meta', {
      element(el) {
        if (
          el.getAttribute('http-equiv')?.toLowerCase() === 'refresh' ||
          (/^(robots|googlebot|bingbot)$/i.test(
            el.getAttribute('name') ?? ''
          ) &&
            /noindex|none/i.test(el.getAttribute('content') ?? '') &&
            !/^(?:noindex,\s*follow)(?:,|$)/i.test(
              el.getAttribute('content') ?? ''
            ))
        )
          invalid = true;
      },
    });
  await parser
    .transform(
      new Response(bytes, {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      })
    )
    .arrayBuffer();
  const html = new TextDecoder().decode(bytes);
  return (
    headings === 1 &&
    matches === 1 &&
    !invalid &&
    /<\/html>\s*$/i.test(html) &&
    !/NEXT_REDIRECT;|NEXT_HTTP_ERROR_FALLBACK;|<!--\$!-->|\$RX\("/.test(html)
  );
}

async function savePage(bucket, key, response, canonical, revision, expires) {
  const bytes = await readBoundedBody(response);
  if (
    !bytes ||
    !(await canonicalDocument(bytes, canonical)) ||
    Date.now() >= expires
  )
    return;
  // Store only approved headers with the body. Long preload links can exceed
  // R2's custom metadata size, so frame the headers as a bounded prefix.
  const prefix = new TextEncoder().encode(
    JSON.stringify([...publicResponseHeaders(response)])
  );
  if (prefix.length > maxHeaders) return;
  await bucket.put(key, await new Blob([prefix, bytes]).arrayBuffer(), {
    customMetadata: {
      revision,
      expires: String(expires),
      offset: String(prefix.length),
    },
  });
}

function downstream(body, headers, status) {
  headers.delete('cdn-cache-control');
  headers.delete('x-baci-comparison-document');
  headers.set('cache-control', 'private, no-store, max-age=0, must-revalidate');
  headers.set('x-baci-compare-cache', status);
  return new Response(body, { headers });
}

async function readPage(bucket, key, revision) {
  const page = await bucket.get(key);
  if (!page) return null;
  const { offset, expires, revision: stored } = page.customMetadata ?? {};
  const start = Number(offset);
  if (
    stored !== revision ||
    !(Number(expires) > Date.now()) ||
    !Number.isSafeInteger(start) ||
    start < 1 ||
    start > maxHeaders ||
    page.size <= start ||
    page.size > start + 1024 * 1024
  ) {
    await page.body.cancel();
    return null;
  }
  const bytes = await page.arrayBuffer();
  const headers = new Headers(
    JSON.parse(new TextDecoder().decode(bytes.slice(0, start)))
  );
  return downstream(bytes.slice(start), headers, 'HIT');
}

export async function handleComparison(request, url, ctx, bucket, fetchImpl) {
  const bypass = () => fetchImpl(request, originOptions);
  const [, category, action, slug, extra] = url.pathname.split('/');
  if (
    url.origin !== origin ||
    url.search ||
    request.method !== 'GET' ||
    !OGABASSEY_CACHEABLE_CATEGORY_SEGMENTS.includes(category) ||
    action !== 'compare' ||
    !slug ||
    slug.length > 514 ||
    extra !== undefined ||
    !allowsPublicHtmlHeaders(request.headers)
  )
    return bypass();
  const document = publicDocument(request);
  const [left, right, rest] = slug.split('-vs-');
  // Legacy aliases, reversed order and escaped keys need Next's resolver.
  if (
    !document ||
    !right ||
    rest !== undefined ||
    left >= right ||
    ![left, right].every(
      (key) => key.length <= 255 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key)
    )
  )
    return bypass();

  const index = await publishedIndex(bucket, category, fetchImpl).catch(
    () => null
  );
  if (!index || !validIndex(index, category)) return bypass();
  if (!index.routes.includes(slug)) {
    return new Response(
      '<!doctype html><title>Comparison unavailable</title><h1>Comparison unavailable</h1><a href="/">Shop Ogabassey</a>',
      {
        status: 404,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'x-robots-tag': 'noindex, follow',
          'cache-control': 'private, no-store',
          'x-baci-compare-cache': 'REJECT',
        },
      }
    );
  }
  const mode = document.bucket;
  const key = ['v1/pages', category, mode, slug].join('/');
  const hit = await readPage(bucket, key, index.revision).catch(() => null);
  if (hit) return hit;

  // Do not forward caller headers, cookies or routing overrides on a fill.
  const canonical = origin + url.pathname;
  const clean = new Request(canonical, {
    headers: {
      accept: 'text/html',
      'user-agent': document.agent,
    },
    redirect: 'manual',
  });
  const started = Date.now();
  const response = await fetchImpl(clean, originOptions);
  const h = response.headers;
  const expires =
    started + lifetime(h, mode) - Number(h.get('age') ?? 0) * 1000;
  if (
    !eligibleResponse(response) ||
    !(expires > Date.now() && expires <= started + pageAge) ||
    /noindex|none/i.test(h.get('x-robots-tag') ?? '') ||
    /stale/i.test(h.get('x-vercel-cache') ?? '')
  )
    return response;
  ctx.waitUntil(
    savePage(
      bucket,
      key,
      response.clone(),
      canonical,
      index.revision,
      expires
    ).catch(() => undefined)
  );
  return downstream(response.body, new Headers(h), 'MISS');
}
