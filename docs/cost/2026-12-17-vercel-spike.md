# Baci Vercel cost investigation, 17 December 2026

The daily target is $1.50 of variable charges. Vercel usage for Dec 9–16 attributed $34.58 to baci. The seat adds $20 per cycle. The following billing days start at 08:00 UTC. The last column counts production deployments created in each window that reached READY.

| Dec | Usage USD | ISR writes | Active CPU | Memory | Origin transfer | Deployments |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 9 | 2.63 | 0.63 | 0.89 | 0.43 | 0.34 | 3 |
| 10 | 3.11 | 0.70 | 1.09 | 0.51 | 0.40 | 3 |
| 11 | 3.55 | 0.83 | 1.24 | 0.55 | 0.47 | 9 |
| 12 | 4.74 | 1.44 | 1.46 | 0.61 | 0.64 | 5 |
| 13 | 4.76 | 1.36 | 1.51 | 0.65 | 0.64 | 5 |
| 14 | 5.63 | 1.67 | 1.75 | 0.70 | 0.75 | 7 |
| 15 | 5.64 | 1.78 | 1.67 | 0.70 | 0.78 | 12 |
| 16 | 4.51 | 1.28 | 1.47 | 0.58 | 0.62 | 10 |

## Catalog invalidation

The Dec 12 catalog work recorded 56 product page edits and 521 category links restored in one wave. These touch the existing products and product_categories triggers. The live table also had 998 products whose **latest** update fell on Dec 15 UTC. That field cannot reconstruct all mutations. No new outbox trigger was found for Dec 11–12.

1. The product and membership triggers call enqueue_storefront_cache_targets. For an active product this can queue its exact slug and ID as well as the merchant slug and both verified domains. The slug and domain rows share a generation.
2. The VPS runs the authenticated drain every two minutes. Each successful exact finish calls enqueue_storefront_cache_targets again, including when another exact finish just enqueued the same storefront. This preserves the required exact-before-final-broad purge order. A broad drain expires merchant, feature, domain, product and category tags, deletes Vercel publication tags and purges Cloudflare hosts. Pages and their Next.js segment representations share dependencies.
3. [PR 4878](https://github.com/ogabasseyy/Baci/pull/4878) recorded 1,820 queued product targets. Its Dec 15 throughput fix raised the batch and tick limits from 5/10 to 20/60. With a full backlog the new limits still allowed three fresh broad generations in one tick. Concurrent siblings also repeated Next expiration calls before provider request coalescing.
4. The patch shares equivalent work within the request. In a full mixed batch it purges the broad targets immediately but holds successful claims while processing the same merchant's exact work. PostgreSQL advances the generation without releasing the claim. Finishing the original token makes superseding work eligible on the next two-minute tick. Small edits retain immediate follow-up. Failures retain retry handling. The new storefront_cache_drain log counts actual broad and product drains separately from claimed rows.

A disposable PostgreSQL 17 replay used the repository outbox fixture and claim/finish functions with one slug, two hosts, 1,820 synthetic exact targets and successful provider outcomes. The replay varied claim sizes and acknowledgment order and checked that every generation finished. It excluded network latency, concurrent edits, the 30-second claim cutoff and provider failures.

| Policy | Two-minute ticks | Broad rows | Broad generation batches | Exact finishes |
| --- | ---: | ---: | ---: | ---: |
| Previous 5/10 | 456 | 2,733 | 911 | 1,820 |
| Current 20/60 | 36 | 327 | 109 | 1,820 |
| Patched 20/60 | 33 | 99 | 33 | 1,820 |

This models 70% fewer broad generation batches relative to current production. It does not measure billable writes. The generation counters date from July 27. At 10:32 UTC the three rows were complete at 55,976 each and had last changed at 05:04 UTC. No other pending targets remained. The 172 home writes in the supplied 12-hour window cannot all be assigned to that queue. The merchant cache profile also revalidates after 300 seconds. Deployment churn, timed refreshes and traffic are additional candidates. Observability Plus was disabled, so the triggering-tag breakdown could not be recovered. Keep the short tenant ownership fallback and the durable order guarantees.

## Comparisons

The nested listing branch set s-maxage=300 for browsers without a split downstream directive. Two real GETs of the Redmi Note 17 Pro 5G comparison returned Cloudflare MISS then HIT. A self-pair streamed HTTP 200 with noindex and the same 300-second header. The PPR shell status alone cannot distinguish eligible pages. The Dec 12 [sitemap change](https://github.com/ogabasseyy/Baci/pull/4812) filtered unmaintained links but did not prevent old or invented requests.

From 10:25:53 through 10:33:22 UTC, 50 matching request logs contained 50 distinct paths, none in the 113 comparison URLs of the commercial-support sitemap. Two separate samples of 50 logs matching COMPARE_ROUTE_404 contained 71 explicit unapproved pairs and 16 brand mismatches in total. These targeted samples establish high path diversity and failed approvals. They cannot measure bot share, prefetch share or the fraction of all traffic that failed.

On Dec 17 the 113 hints exactly matched the live sitemap. The patch uses one-hour split headers for these public paths, preserves short fallback headers for unlisted pairs, and excludes session, preview, router and metadata-blocking requests. The existing separate bot cache can retain HTTP 200 responses for 30 minutes, including streamed misses. Verify actual edge hits independently of the origin headers. Refresh the positive hints in ogabassey-compare-cache-paths.ts from sorted unique /category/compare/pair locations in the [commercial sitemap](https://ogabassey.com/sitemap/commercial-support.xml) when the catalog changes. These hints never decide routing. Self-pairs use the published-store hard 404 check. A compact revision-keyed product and brand index rejects other unmaintained pairs before loading a second category projection of up to 600 products. These misses get a 60-second local revalidation interval. Newly introduced and legacy pages still use the live resolver.

## Quiz

At inspection the flock-protected VPS loop delegated publication and privacy to the Web POST using the Cloudflare coordinator credential held on Web. The minute fallback shares the lock. The only retained result at inspection was a completed test_published event, sealed Dec 11 at 17:43:02 UTC. Retention lasts seven days. No scheduled or active events appeared. Fifty consecutive POSTs returned 200 over 799 seconds with 16.33 seconds median spacing.

The patch removes scheduled Web publication from both VPS modes. At 2,800 calls in 12 hours the target is about 5,600 fewer Vercel invocations per comparable day. Four CPU minutes per 12 hours correspond to about $0.022/day in CPU at the cycle average. Memory and transfer savings need live measurement. The VPS now runs publication and privacy directly against Cloudflare. Retained checks stay at 15 seconds and active or pending checks at five seconds. The quiet period after Dec 18 may be natural expiry. Compare like retention states before crediting savings.

## Rollout and cost check

The [Quiz Worker and VPS cutover](../runbooks/quiz-edge-archive-retention.md#direct-vps-publication-and-privacy) went live separately on Dec 17. After the managed VPS deployment, confirm both the persistent publisher and cron fallback still call Cloudflare directly. Retire the temporary VPS override only after confirming both.

After draft review, full CI and release approval, record the current production Web, VPS and storefront Worker versions for rollback. Use the VPS prebuilt production pipeline for Web and deploy the matching purge code on the VPS. Confirm both before deploying the storefront Worker with `infra/cloudflare-bot-cache/wrangler.jsonc`. The quiz deployment is independent. No database or Cloudflare rule changes are needed for the variant cache. Compare equivalent billing days with [the cost measurement runbook](vercel-storefront-cost-measurement.md).

- Check the first bulk edit for one broad drain per fully covered merchant generation, continued exact completions and a final follow-up after the last product. Watch pending age, dead letters and failures. Verify a changed price on the PDP, category and home page.
- Repeat anonymous GETs of a known comparison, check the one-hour CDN headers and HIT, and verify a self-pair returns 404. Check signed-in, RSC and preview variants for no-store. Compare unique unapproved paths and active CPU per invocation.
- During retained and active periods, expect zero scheduled quiz GETs or POSTs to Vercel. Verify prompt wakeup at event changes and privacy propagation.
- Separate the seat from usage. Dec 16 needs a $3.01/day reduction. At the cycle's blended $27.62/165 CPU-hours, 18 CPU minutes per 12 hours equal about $0.10/day. Even removing those CPU charges and the entire $1.28 ISR write line leaves roughly $3.13/day if all other charges hold. Measure collateral CPU, memory and transfer reductions before projecting savings. If still over budget, rank the remaining routes by origin bytes, GB-hours and CPU, and compare cold regeneration after deployments with steady traffic. Do not infer dollars from tag counts.

## Follow-up on CPU, memory and transfer

On Dec 17 around 11:14 UTC, the project's rolling 12-hour [Functions](https://vercel.com/basseys-projects-d7395611/baci/observability/vercel-functions) and [PPR](https://vercel.com/basseys-projects-d7395611/baci/observability/ppr) dashboards showed 59K function invocations, approximately 3 hours active CPU, 281 ms p75 active CPU and 492 MB average memory usage against 2.05 GB provisioned. There were 29K dynamic PPR invocations, alongside 21K shell misses, 2.6K stale shells and 6.2K shell hits. A shell hit can still invoke dynamic code. The iPhone 15 shell showed 100% hits with 347 dynamic invocations. Route rows split concrete product paths, so sorting by the largest single row understates the cost of product pages as a group.

| Route family | CDN requests | Cached | Outgoing CDN bytes | Function detail |
| --- | ---: | ---: | ---: | --- |
| Product pages | 18K | 23.1% | 688.6 MB | iPhone 14 Pro alone had 517 invocations, 2m CPU |
| Comparison | 4.3K | 53% | 111.57 MB | 4.3K invocations, 14m CPU |
| Blog articles | 3.2K | 10.6% | 110.06 MB | No aggregate CPU row |
| Event intake | 4.3K | 0% | 0.31 MB | 4.3K invocations, 4m CPU |

These are [CDN delivery](https://vercel.com/basseys-projects-d7395611/baci/observability/fast-data-transfer) bytes. They indicate response size and demand. They do not measure Fast Origin Transfer. Do not multiply these bytes by the origin rate, convert average process usage to GB-hours, or sum the middleware and function request counts. No paid telemetry was enabled.

### Cloudflare evidence

A separate rolling 12-hour Cloudflare adaptive analytics sample on ogabassey.com grouped successful HTML requests by user agent. The browser or crawler can supply any user agent. Counts are estimates and rolling windows differ slightly.

| User agent | HTML 200 | Dynamic | Miss | Hit |
| --- | ---: | ---: | ---: | ---: |
| Googlebot | 8,169 | 6,261 | 1,758 | 77 |
| Meta WebIndexer | 7,956 | 4,566 | 2,918 | 433 |
| Meta ExternalAgent | 2,437 | 58 | 1,564 | 759 |

The three groups accounted for 18,562 of 29,793 successful HTML requests (62.3%) and 809 MB of 1,303 MB delivered. Columns omit other cache states. OgabasseyCatalogAudit contributed 945 requests including 805 misses. A separate comparison-path sample across statuses counted 6,504 requests, including 4,263 labelled Googlebot or one of the two Meta agents. Cloudflare and Vercel counts are taken at different layers.

The original bot Worker excluded nonempty queries. On the iPhone 14 Pro PDP, 397 of 400 Googlebot-labelled requests were dynamic. A canonical probe hit the bot partition, and two probes of an actual variant URL returned Cloudflare DYNAMIC and Vercel BYPASS. The document was 403,023 bytes uncompressed with 64 distinct variantId links and a 67,187-character ProductGroup script. A 125-second read-only Worker sample observed 114 GETs. Of 33 Googlebot-labelled requests on two-segment paths excluding blog, account, assets, API and relay traffic, 26 had variantId. This is a short sample, not a 12-hour query breakdown. No raw request headers or query values are recorded here.

### Product lookup and backend work

The early image preload and route control independently requested the same variant-aware data. Both race orders reproduced two application reads. The patch shares one successful lookup per merchant and exact product slug within the React render. An authoritative read retries a failed preload once. A routing-first failure propagates. Full details, canonicalization and variant selection still run normally. This removes one call site per matching render. An inner Next cache hit could already avoid a physical database call.

The [External APIs](https://vercel.com/basseys-projects-d7395611/baci/observability/external-apis) dashboard showed 436K Supabase calls. Independent project-wide PostgreSQL statement deltas over 505 seconds included 238 product core reads (7.09 s SQL), 187 cluster guide reads (41.84 s SQL), and 291 storefront snapshot reads (0.70 s SQL). These include non-Vercel clients. The largest elapsed-time statement was a long-poll event consumer, excluded from the storefront diagnosis.

### Decision thresholds

On Dec 16, CPU, provisioned memory, origin transfer and ISR writes contributed about $3.94 combined. Other metered usage contributed about $0.57. At unchanged other usage the four drivers must fall by about 76.5% together. An 80% cut would leave about $1.36/day as a planning scenario. The replay and the application read reduction do not establish that saving.

1. Compare equivalent 24-hour billing windows after the web and VPS releases. Record deployment counts, quiz state, catalog writes and crawler volume. Split PDP, compare, blog and API traffic. Measure cluster-guide wall time and PDP core calls per render before changing timeouts.
2. Measure the share of eligible variant requests that hit in the same Cloudflare location within five minutes. Group by metadata mode. Unique variants still require a render. Keep identifiers out of logs.
3. Keep search indexing and commerce links intact. Avoid repeated full-catalog audit crawls on unchanged rows. Verify cloud billing after any change before attributing savings.

### Variant HTML and PDP follow-up

The Worker uses the [Cloudflare Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/) for anonymous HTML GETs on the apex storefront with a single canonical `variantId` UUID. Each product, category, variant and metadata mode gets a separate entry per location. Requests with cookies, authorization, RSC, prefetch, mixed queries or offers bypass it. A miss streams a clean document request through to the shopper. The copy must finish, match the server-resolved SKU, canonical and noindex directive, and include ProductGroup markup and the variant link. Redirects, streamed errors, unexpected Vary, cookies and responses over 1 MiB are ineligible. Hits remain private and no-store downstream.

The edge adds at most 300 seconds from the start of the origin fetch, with no stale serving. This limit does not bound the age of the underlying origin data. Each exact product purge also removes the apex generation URL at `/.baci-variant/v1/<slug>`. A fresh random generation precedes the next fill, so late writes to the old generation stay unreachable. Whole-host eviction remains in place for broad invalidations. The URL budget increases from 15 to 16 batches of 30 to keep a typical 50-product edit targeted.

Exact ID requests bypass attribute scans for redirect checks and normalize only the uniquely selected row for initial selection and preload. The full product remains available for interactive changes and structured data. Mixed selections use the original resolver. Concurrent identical public reads of category guide candidates and linked product guides share one pending query per process and key. Cache tags, publication filters, classification, timeouts and retry behavior remain in place.

The Dec 17 product sitemap contained 2,115 URLs. Of these, 202 were in 18 categories outside the shared bot path list. Only the variant cache includes these additional categories. The eligibility check parses the ProductGroup JSON-LD and requires a single canonical, one matching variant and an Offer with the same URL and a finite nonnegative price. Links elsewhere in the document cannot qualify a response. Recheck the category list against the product sitemap when the catalog changes. Plain PDPs in the cameras, memory-cards and headphones samples returned Cloudflare DYNAMIC despite 1,800-second CDN headers. General cache rule coverage needs separate verification.

Local verification used 192 web tests and ten Worker tests. In a local replay of an anonymous iPhone 14 Pro response, the old document stayed uncached. Adding only the resolver marker to the fixture produced a MISS followed by a byte-identical HIT with all 64 variant links. This exercises the bundle against representative HTML. Live cache eligibility, worldwide eviction and billing still require release verification.

1. Release the web and worker-side purge changes first. Confirm the resolver marker on a valid URL and its absence on an unknown ID. Verify [single-file purge](https://developers.cloudflare.com/cache/how-to/purge-cache/) accepts the new URL and broad invalidations complete.
2. Release the Cloudflare Worker separately. In one location repeat a valid anonymous document GET after the first stream finishes. Expect `x-baci-variant-cache: MISS` then `HIT`. Check two variants and both metadata modes, including selection after hydration, image, price, canonical, noindex and ProductGroup offers. Confirm private and RSC bypass.
3. Verify a price edit retires both variants across locations, including one in flight. Check a stock change too. Roll back the Worker first on any mismatch or failure. Keep the purge targets until older entries expire.
4. Start measurement at the first complete billing boundary after release. At 12:24 UTC on Dec 17, Vercel attributed $0.68 to baci since 08:00 UTC, before the storefront release. This partial window cannot establish daily savings. Compare equivalent 24-hour windows for active CPU, provisioned GB-hours, origin GB, ISR units and actual usage charges. Include Cloudflare Worker costs separately. A low repeat rate limits the benefit even for high crawler volume. The target remains under $1.50/day in metered Vercel usage.
