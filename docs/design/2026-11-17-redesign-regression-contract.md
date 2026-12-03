# Ogabassey redesign: functional and SEO contract

The redesign must improve the existing implementation, not replace working
server/data/SEO behavior with presentation-only fixtures. Work proceeds one
journey at a time. No deployment or production configuration changes are
currently authorized.

## Preserve recent merged work

Review the current implementation and relevant merged PRs before each journey:

- #3871, #3921, #3986: merchant title templates and meaningful title truncation.
- #4083: robots, parameter selection deindexing and invalid-route responses.
- #4105: stable JSON-LD entity identity and tenant-safe seller binding.
- #4018, #4120: factual product variants, shipping/returns and policy copy.
- #3988, #4121: stock eligibility and advertised variant price projections.
- #4114, #4125: grounded recommendations and contextual commerce links.
- #3870: hub prerendering and metadata delivery in the document head.

The branch must incorporate applicable newer main changes before release.
As of 17 November, newer wallet (#4336, #4341), swap (#4332) and utility
payment availability (#4302) changes require reconciliation before redesigning
those journeys. A shared header does not mean a route's content is redesigned.

## Per-journey acceptance

1. Trace route, server data, tenant resolution, cache boundaries and interactive
   mutations. Keep authoritative pricing, inventory, payment idempotency and
   RLS intact. Do not cache private customer/cart data publicly.
2. Record real titles, canonical, robots, status/redirect, heading hierarchy,
   structured data and crawlable contextual links before and after changes.
   Preserve deliberate private-route noindex, including cart and checkout.
3. Keep visible facts aligned with catalog/policy data and JSON-LD. Do not invent
   reviews, specifications, availability, discounts or delivery promises.
4. Verify light/dark, mobile/desktop, keyboard, loading, empty and error states.
   Reuse existing components and server data instead of parallel mock logic.
5. Reproduce bugs with focused tests before fixes; run affected tests afterward.
   Use docs/perf/storefront-visual-regression.md for production-build visual,
   request and performance comparison. Synthetic component previews and unit
   tests do not establish route integration, Lighthouse or field CWV results.
6. Report local checks, integrated preview, CI/review and release separately.
   No deployment until authorized and unresolved regressions are addressed.

## First server improvement

Checkout previously awaited loadPublishedExperience for every fresh checkout,
even though only new-template can change selection based on the result.
Restrict that lookup to new-template. Preserve manifest success/failure handling,
unknown merchant behavior, custom-domain cart URLs and Oxygen order resume.
This removes an unnecessary dependency; no measured latency gain is claimed.
