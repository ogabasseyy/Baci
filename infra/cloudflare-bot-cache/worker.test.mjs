import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  BOT_HTML_EDGE_TTL_SECONDS,
  buildCloudflareBotExclusionExpression,
  CLOUDFLARE_RULE_LOWER_BOT_SUBSTRINGS,
  ELIGIBLE_STOREFRONT_HOSTS,
  isCacheablePublicStorefrontHtmlPath,
  isEligibleBotHtmlCacheRequest,
  OGABASSEY_CACHEABLE_CATEGORY_SEGMENTS,
  STOREFRONT_METADATA_BLOCKING_BOT_USER_AGENT_REGEX,
  STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM,
} from './bot-cache-policy.mjs';
import {
  BOT_BYPASS_CACHE_RULE_REF,
  BOT_PARTITIONED_CACHE_RULE_REF,
  buildBotEdgeCacheRules,
  CLOUDFLARE_FREE_EXPRESSION_MAX_LENGTH,
} from './build-bot-bypass-cache-rule.mjs';
import { createBotCacheHandler, sanitizeRedirectLocation } from './worker.mjs';

const CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const GOOGLEBOT_UA =
  'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const GPTBOT_UA = 'GPTBot/1.1 (+https://openai.com/gptbot)';
const SEMRUSH_UA =
  'Mozilla/5.0 (compatible; SemrushBot/7~bl; +http://www.semrush.com/bot.html)';

test('bot-cache-policy matches storefront-metadata-cache-bots.ts and storefront-cache.ts SSoTs', async () => {
  const [webBotsSource, webCacheSource] = await Promise.all([
    readFile(
      new URL(
        '../../apps/web/src/config/storefront-metadata-cache-bots.ts',
        import.meta.url
      ),
      'utf8'
    ),
    readFile(
      new URL('../../apps/web/src/config/storefront-cache.ts', import.meta.url),
      'utf8'
    ),
  ]);

  assert.ok(
    webBotsSource.includes(`'${STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM}'`)
  );

  for (const token of [
    'Googlebot',
    'Chrome-Lighthouse',
    'GPTBot',
    'ChatGPT-User',
    'OAI-SearchBot',
    'ClaudeBot',
    'PerplexityBot',
    'SiteAuditBot',
    'SemrushBot',
    'AhrefsBot',
    'Screaming Frog SEO Spider',
    'WhatsApp',
    'Twitterbot',
    'facebookexternalhit',
  ]) {
    assert.ok(webBotsSource.includes(token));
    assert.equal(
      STOREFRONT_METADATA_BLOCKING_BOT_USER_AGENT_REGEX.test(token),
      true
    );
  }

  const hostBlockMatch = webCacheSource.match(
    /customHostnames:\s*\[([\s\S]*?)\]/
  );
  assert.ok(hostBlockMatch, 'expected customHostnames in storefront-cache.ts');
  const webHosts = [...hostBlockMatch[1].matchAll(/'([^']+)'/g)].map(
    (m) => m[1]
  );
  assert.deepEqual([...ELIGIBLE_STOREFRONT_HOSTS], webHosts);

  const blockMatch = webCacheSource.match(
    /cacheableCategorySegments:\s*\[([\s\S]*?)\]/
  );
  assert.ok(
    blockMatch,
    'expected cacheableCategorySegments in storefront-cache.ts'
  );
  const webCategorySegments = [...blockMatch[1].matchAll(/'([^']+)'/g)].map(
    (m) => m[1]
  );
  assert.deepEqual(OGABASSEY_CACHEABLE_CATEGORY_SEGMENTS, webCategorySegments);
  for (const segment of webCategorySegments) {
    assert.equal(isCacheablePublicStorefrontHtmlPath(`/${segment}`), true);
    assert.equal(
      isCacheablePublicStorefrontHtmlPath(`/${segment}/sample-pdp`),
      true
    );
  }

  const cfExpr = buildCloudflareBotExclusionExpression();
  for (const substring of CLOUDFLARE_RULE_LOWER_BOT_SUBSTRINGS) {
    assert.ok(
      cfExpr.includes(`lower(http.user_agent) contains "${substring}"`)
    );
  }
});

test('both priming orders stay strictly cache-isolated despite origin CDN-Cache-Control: no-store and Vary: RSC', async () => {
  const edgeCache = new Map();
  const originCalls = [];

  const simulatedEdgeFetch = (input, init) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const cacheKey = req.url;
    const isBotSubrequest = Boolean(init?.cf?.cacheEverything);

    if (init?.cf?.cacheTtl !== -1 && edgeCache.has(cacheKey)) {
      const cached = edgeCache.get(cacheKey);
      const headers = new Headers(cached.headers);
      headers.set('cf-cache-status', 'HIT');
      return Promise.resolve(
        new Response(cached.body, { headers, status: cached.status })
      );
    }

    originCalls.push({
      cf: init?.cf,
      cookie: req.headers.get('cookie'),
      url: req.url,
    });

    if (isBotSubrequest) {
      const botBody =
        '<html><head><title>Full Bot Metadata</title></head></html>';
      const headers = new Headers({
        'cache-control': 'private, no-store, max-age=0, must-revalidate',
        'cdn-cache-control': 'private, no-store',
        'cf-cache-status': 'MISS',
        'content-type': 'text/html; charset=utf-8',
        vary: 'RSC, Next-Router-State-Tree, Next-Router-Prefetch, Accept-Encoding',
      });
      if (init.cf.cacheTtlByStatus?.['200-200'] === BOT_HTML_EDGE_TTL_SECONDS) {
        edgeCache.set(cacheKey, { body: botBody, headers, status: 200 });
      }
      return Promise.resolve(new Response(botBody, { headers, status: 200 }));
    }

    const humanBody =
      '<html><head><title>Streaming PPR Shell</title></head></html>';
    const headers = new Headers({
      'cache-control': 'public, max-age=0, must-revalidate',
      'cdn-cache-control':
        'max-age=1800, stale-while-revalidate=86400, stale-if-error=86400',
      'cf-cache-status': 'MISS',
      'content-type': 'text/html; charset=utf-8',
    });
    if (init?.cf?.cacheTtl !== -1) {
      edgeCache.set(cacheKey, { body: humanBody, headers, status: 200 });
    }
    return Promise.resolve(new Response(humanBody, { headers, status: 200 }));
  };

  const handler = createBotCacheHandler({ fetchImpl: simulatedEdgeFetch });
  const pdpUrl = 'https://ogabassey.com/smartphones/iphone-16-pro-max';

  const firstBotRes = await handler(
    new Request(pdpUrl, {
      headers: { cookie: '__cf_bm=abc123', 'user-agent': GOOGLEBOT_UA },
    })
  );
  assert.equal(firstBotRes.headers.get('cf-cache-status'), 'MISS');
  assert.equal(firstBotRes.headers.get('x-baci-bot-cache'), 'partitioned-30m');
  assert.match(await firstBotRes.text(), /Full Bot Metadata/);
  assert.equal(originCalls[0].cookie, null);

  const humanAfterBotRes = await handler(
    new Request(pdpUrl, { headers: { 'user-agent': CHROME_UA } })
  );
  assert.equal(
    humanAfterBotRes.headers.get('cache-control'),
    'public, max-age=0, must-revalidate'
  );
  assert.match(await humanAfterBotRes.text(), /Streaming PPR Shell/);

  const secondBotRes = await handler(
    new Request(pdpUrl, { headers: { 'user-agent': GPTBOT_UA } })
  );
  assert.equal(secondBotRes.headers.get('cf-cache-status'), 'HIT');
  assert.match(await secondBotRes.text(), /Full Bot Metadata/);

  const thirdBotRes = await handler(
    new Request(pdpUrl, { headers: { 'user-agent': SEMRUSH_UA } })
  );
  assert.equal(thirdBotRes.headers.get('cf-cache-status'), 'HIT');
  assert.equal(originCalls.length, 2);

  // External spoof attempt on private route strips internal bucket & disables cache
  await handler(
    new Request(
      'https://ogabassey.com/checkout?__baci_metadata_cache_bucket=metadata-blocking',
      { headers: { 'user-agent': CHROME_UA } }
    )
  );
  assert.equal(originCalls[2].url, 'https://ogabassey.com/checkout');
  assert.deepEqual(originCalls[2].cf, {
    cacheEverything: false,
    cacheTtl: -1,
  });
});

test('bypasses disallowed shapes, sanitizes redirect Location, and builds valid Free-plan Cache Rules', async () => {
  for (const req of [
    new Request('https://ogabassey.com/checkout', {
      headers: { 'user-agent': GOOGLEBOT_UA },
    }),
    new Request('https://ogabassey.com/api/storefront/products', {
      headers: { 'user-agent': GOOGLEBOT_UA },
    }),
    new Request('https://ogabassey.com/smartphones?brand=apple', {
      headers: { 'user-agent': GOOGLEBOT_UA },
    }),
    new Request('https://ogabassey.com/smartphones/', {
      headers: { 'user-agent': GOOGLEBOT_UA },
    }),
    new Request('https://ogabassey.com/smartphones', {
      headers: { rsc: '1', 'user-agent': GOOGLEBOT_UA },
    }),
    new Request('https://ogabassey.com/smartphones', {
      headers: { accept: 'text/markdown', 'user-agent': GPTBOT_UA },
    }),
    new Request('https://ogabassey.com/smartphones', {
      headers: { cookie: 'sb-auth-token=secret', 'user-agent': GOOGLEBOT_UA },
    }),
    new Request('https://ogabassey.com/blog/post-a/opengraph-image', {
      headers: { 'user-agent': 'Twitterbot/1.0' },
    }),
    new Request('https://blog.ogabassey.com/legacy-post', {
      headers: { 'user-agent': GOOGLEBOT_UA },
    }),
  ]) {
    assert.equal(isEligibleBotHtmlCacheRequest(req), false);
  }

  assert.equal(
    sanitizeRedirectLocation(
      '/smartphones/iphone-16?__baci_metadata_cache_bucket=metadata-blocking&ref=canon',
      'https://ogabassey.com/products/iphone-16'
    ),
    '/smartphones/iphone-16?ref=canon'
  );

  const handler = createBotCacheHandler({
    fetchImpl: () =>
      Promise.resolve(
        new Response(null, {
          headers: {
            location:
              'https://ogabassey.com/terms?__baci_metadata_cache_bucket=metadata-blocking',
          },
          status: 308,
        })
      ),
  });
  const redirectRes = await handler(
    new Request('https://ogabassey.com/terms-and-conditions', {
      headers: { 'user-agent': GOOGLEBOT_UA },
    })
  );
  assert.equal(redirectRes.status, 308);
  assert.equal(
    redirectRes.headers.get('location'),
    'https://ogabassey.com/terms'
  );

  const [bypassRule, partitionedCacheRule] = buildBotEdgeCacheRules();
  assert.equal(bypassRule.ref, BOT_BYPASS_CACHE_RULE_REF);
  assert.ok(
    bypassRule.expression.includes(
      'not (http.request.uri.query eq "__baci_metadata_cache_bucket=metadata-blocking")'
    )
  );
  assert.ok(
    bypassRule.expression.length < CLOUDFLARE_FREE_EXPRESSION_MAX_LENGTH
  );

  assert.equal(partitionedCacheRule.ref, BOT_PARTITIONED_CACHE_RULE_REF);
  assert.equal(
    partitionedCacheRule.action_parameters.edge_ttl.mode,
    'override_origin'
  );
  assert.equal(partitionedCacheRule.action_parameters.vary, undefined);
  assert.ok(
    partitionedCacheRule.expression.length <
      CLOUDFLARE_FREE_EXPRESSION_MAX_LENGTH
  );
});
