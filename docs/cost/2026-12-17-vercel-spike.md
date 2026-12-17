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

The patch uses one-hour split headers for the 113 known public paths only, preserves short fallback caching for unlisted pairs, and excludes session, preview, router and metadata-blocking requests. Refresh the positive hints in ogabassey-compare-cache-paths.ts from sorted unique /category/compare/pair locations in the [commercial sitemap](https://ogabassey.com/sitemap/commercial-support.xml) when the catalog changes. These hints never decide routing. Self-pairs use the published-store hard 404 check. A compact revision-keyed product and brand index rejects other unmaintained pairs before loading a second category projection of up to 600 products. These misses get a 60-second local revalidation interval. Newly introduced and legacy pages still use the live resolver.

## Quiz

The live flock-protected process-quiz-finalization.sh --loop runs database maintenance on the VPS. It delegates publication and privacy to the Web POST which holds the Cloudflare coordinator credential. The minute fallback shares the lock. The only retained result at inspection was a completed test_published event, sealed Dec 11 at 17:43:02 UTC. Retention lasts seven days. No scheduled or active events appeared. Fifty consecutive POSTs returned 200 over 799 seconds with 16.33 seconds median spacing.

The patch reduces acknowledged retained polling from 15 to 60 seconds, approximately 5,760 to 1,440 calls per day before processing time. Active or pending work keeps five-second checks. Observed mutations retain the two-second floor. Privacy changes outside the three watched tables can wait up to a minute plus sweep time. The quiet period after Dec 18 may be natural expiry. Compare like retention states before crediting savings.

## Rollout and cost check

Release both Web and the VPS worker through the normal reviewed pipeline. No database or Cloudflare rule changes are needed. Compare equivalent billing days with [the cost measurement runbook](vercel-storefront-cost-measurement.md).

- Check the first bulk edit for one broad drain per fully covered merchant generation, continued exact completions and a final follow-up after the last product. Watch pending age, dead letters and failures. Verify a changed price on the PDP, category and home page.
- Repeat anonymous GETs of a known comparison, check the one-hour CDN headers and HIT, and verify a self-pair returns 404. Check signed-in, RSC and preview variants for no-store. Compare unique unapproved paths and active CPU per invocation.
- During a retained-only period, expect about 60 successful quiz POSTs per hour. Verify prompt wakeup at event changes and privacy propagation.
- Separate the seat from usage. Dec 16 needs a $3.01/day reduction. At the cycle's blended $27.62/165 CPU-hours, 18 CPU minutes per 12 hours equal about $0.10/day. Even removing those CPU charges and the entire $1.28 ISR write line leaves roughly $3.13/day if all other charges hold. Measure collateral CPU, memory and transfer reductions before projecting savings. If still over budget, rank the remaining routes by origin bytes, GB-hours and CPU, and compare cold regeneration after deployments with steady traffic. Do not infer dollars from tag counts.
