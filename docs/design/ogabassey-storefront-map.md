# Ogabassey storefront map

Start here when planning a full redesign or picking up a single journey. This map covers the customer-facing Ogabassey web storefront on Baci, including shared UI, entry points, intermediate states and fallback screens. The mobile apps and merchant dashboards have separate interfaces. Agents building another Baci storefront can use [the build checklist](#build-a-baci-storefront) with the route inventory as a reference.

The paths below are relative to the merchant host. In code, routes live under `apps/web/src/app/(storefront)/[slug]`. Parentheses in the source directories are Next.js route groups. A tenant can also have a URL prefix. Resolve links through the storefront's existing merchant-aware helpers. Brackets indicate dynamic segments and do not require a design for each SKU, post or order.

## Shopper journeys

```mermaid
flowchart LR
  Home --> Discovery["Search, categories and all products"]
  Discovery --> Product["Product details"]
  Discovery --> Compare["Compare devices"]
  Compare --> Product
  Product --> Wishlist
  Wishlist --> Product
  Product --> Cart["Cart drawer and cart page"]
  Cart --> Checkout
  Checkout --> Payment["Payment or installment provider"]
  Payment --> Confirmation
  Confirmation --> Tracking
  Confirmation --> Receipts
  Account --> Login["Sign in and return"]
  Account --> Orders
  Orders --> Tracking
  Orders --> Receipts
  Account --> Settings["Settings and saved addresses"]
  Bell["Header bell"] --> Inbox["Notifications"]
  Account --> Inbox
  Home --> Services["Repair, trade-in, IMEI and unlock"]
  Home --> Wallet["Wallet and device savings"]
  Home --> Content["Blog, reviews, about and help"]
```

## Route inventory

**Redesigned locally** means the redesign has been worked on in this branch. Each route still needs its own evidence for release. **Review** means the route needs a dedicated design and behavior walkthrough. **Routing** means verify the redirect, return path or error contract and design any user-visible fallback. Progress applies to the listed surface only.

| Surface | Merchant paths | Source group | Progress and states to cover |
| --- | --- | --- | --- |
| Home | `/` | `(home)` | Redesigned locally. Search below the intro and docked on scroll, illustrated hero, eight scalloped shortcuts in a mobile 4×2 grid and desktop row, financing and sustainability copy, Google reviews opened from the footer. |
| Browse and search | `/products`, `/search`, `/[category]` | `(catalog)/(listing)` | Redesigned locally. Search suggestions, empty query, zero matches, search errors, filters, sort, pagination, mobile filter sheet and no-stock results. |
| Discovery landings | `/collections/[handle]`, `/[category]/brands/[brandSlug]`, `/[category]/brands/[brandSlug]/families/[familySlug]`, `/[category]/graphics/[graphicsSlug]`, `/[category]/best-under/[priceBandSlug]` | `(catalog)/(listing)` | Redesigned locally across all five route families. Scoped tests cover canonical metadata, listing data and a synthetic published collection. Real collection availability and browser checks are pending. |
| Compare | `/compare`, `/[category]/compare`, `/[category]/compare/[comparisonSlug]` | `(catalog)/(listing)` | Hub and comparison detail redesigned locally. Focused tests cover the device picker, duplicate prevention, merchant/category scope, reset and comparison detail. Verify live selection and indexed pages in the browser. |
| Product details | `/[category]/[productSlug]`, `/products/[productSlug]` | `(catalog)/(pdp)` | Redesigned locally. Check both route forms and their canonical relationship. Test condition, stock, variant, pricing, financing, media, specs, reviews and related products. On fresh and repeat server responses, compare brand, family and related device links as well as structured data. Verify that incomplete inventory cannot publish unverified destinations. |
| Legacy product URL | `/product/[productSlug]` | `(catalog)/(pdp)` | Routing. Validate legacy redirect and unknown product. |
| Cart and wishlist | `/cart`, `/wishlist` | `(commerce)` | Redesigned locally. Populated and empty, cart drawer, quantity, remove, save and unsave, guest and signed-in sessions, stock or price changes. |
| Digital gift cards | `/gift-cards`, `/gift-cards/buy/[giftCardSlug]` | `(commerce)` | Verify the provider-backed catalogue, country and currency, quote changes, wallet or provider payment, receipt and disabled service states using a test fixture. |
| Seasonal catalog | `/black-friday` | Storefront root | Verify active promotions, expired or empty campaign state, and live pricing and stock links. |
| Checkout | `/checkout`, `/checkout/bnpl`, `/checkout/crypto` | `(commerce)` | Main checkout and dedicated BNPL and crypto screens redesigned locally. Mocked tests cover eligibility and provider states. Hosted handoffs still need an isolated browser run. |
| Checkout return and confirmation | `/account/checkout-return`, `/checkout/success`, `/order-success` | `(customer)`, `(commerce)` | Redesigned locally. Credit Direct polling, cancelled and timeout states and the sign-in return were exercised with mocks. Verify matching and duplicate returns with test-provider data. |
| Tracking | `/track-order` | `(commerce)` | Redesigned locally. Guest lookup, missing order, split fulfillment, pickup and courier timeline. |
| Wallet and savings | `/wallet` | `(commerce)` | Redesigned locally. Focused tests cover the single heading across wallet variants. Verify isolated goal funding, transfers, interest, auto-save and provider returns separately. |
| Account access | `/account`, `/account/login` | `(customer)` | Redesigned locally. Signed-in overview and signed-out entry, credential or provider flows, invalid or expired sign-in and return to the original task. |
| Account preferences | `/account/settings`, `/account/addresses`, `/account/notifications` | `(customer)` | Redesigned locally. Profile edits, address add/edit/default/remove, empty and error states. Web notifications currently use the savings inbox. Verify unread filter, read receipts, bulk reads, retry and temporary hiding. |
| Orders and insurance | `/account/orders`, `/account/orders/[orderId]`, `/account/orders/[orderId]/insurance` | `(customer)` | Orders, detail and insurance redesigned locally. Scoped tests cover insurance and account behavior. Verify policy details and receipt links with a synthetic eligible order. |
| Documents | `/receipts`, `/receipts/claim/[token]` | `(customer)` | Redesigned locally. Scoped tests cover expired and used claims, wrong-account recovery and the PDF endpoint. Archive and order PDF controls keep failures on the page. Chromium saved a synthetic PDF with the endpoint filename after an inline error and retry. Verify signed-in route integration and account switching. |
| Account removal and aliases | `/delete-account`, `/my-account`, `/my-account/[...path]` | `(customer)` | Deletion instructions and the Settings entry are redesigned locally using the existing email request. Verify with a synthetic profile. Legacy my-account URLs remain routing checks. |
| Repair | `/repair`, `/repairs`, `/repairs/[deviceSlug]`, `/repair/status` | `(utility)` | Catalog, device detail, quote selection, booking and tracking redesigned locally. Focused tests cover the route and mocked outcomes. Verify actual catalog availability and isolated browser booking and lookup. |
| Trade-in and device checks | `/swap`, `/imei-check`, `/unlock-orders` | `(utility)` | Swap, IMEI and unlock history redesigned locally. Scoped tests cover unlock retrieval and failure. Verify service choice, provider payment or appraisal, and results on synthetic references. |
| Reviews and member utilities | `/reviews`, `/quiz`, `/member-status` | `(utility)` | Reviews, Quiz and Member Status redesigned locally. Mocked tests cover review submission with the correct product and existing quiz and tier controls. Verify populated and empty screens in both browser themes. |
| Blog | `/blog`, `/blog/[postSlug]`, `/blog/category/[categorySlug]`, `/blog/author/[authorSlug]` | `(blog)` | Listing, article, category and author archives redesigned locally. Scoped tests cover heading, canonical metadata, archive behavior and pagination. Browser-check category and author archives. |
| Company and support | `/about`, `/contact`, `/faq` | `(content)` | Redesigned locally. Verify merchant photos take precedence. The five built-in Ikeja photos belong to Ogabassey and load directly from its media CDN. Check contact actions, FAQ navigation and feature visibility. |
| Purchase policies | `/shipping`, `/returns`, `/warranty` | `(content)` | Redesigned locally in light and dark mode with the shared storefront chrome. Uses the approved policy content from main and existing merchant facts. Verify contact and device coverage links, SEO metadata and fallbacks. |
| Privacy and terms | `/privacy`, `/privacy-policy`, `/terms`, `/terms-of-service`, `/terms-and-conditions` | `(content)` | Privacy and Terms redesigned locally in both themes using the shared legal document layout and storefront chrome. Cover section links, merchant policy overrides, contact and provider links, canonical metadata and JSON-LD. Legacy aliases keep their redirect and indexing contracts. |
| Merchant pages and legacy entries | `/pages/[...experiencePath]`, `/pages/about`, `/pages/blog`, `/pages/contact`, `/pages/faq`, `/pages/privacy`, `/pages/rewards`, `/pages/terms` | `(content)` | Rewards and published-content loading and fallback redesigned locally. Scoped tests cover merchant-aware sign-in and redirects. Verify an active synthetic manifest and signed-in rewards. Keep merchant-authored content in the published renderer. |

## Mobile storefront search

| Step | Source | What to build and verify |
| --- | --- | --- |
| Enter search | `apps/mobile-storefront/app/(tabs)/index.tsx`, `hooks/use-home-search.ts`, `app/search.tsx` | Open search from Home with the keyboard-aware composer. Keep the approved Home layout. Show recent searches with Clear, relevant discovery prompts and the existing browse destinations. The legacy Home overlay is available with `EXPO_PUBLIC_SEARCH_COMPOSER_ENABLED=false`. |
| Type, submit and follow up | `apps/mobile-storefront/components/search/SearchScreenComposer.tsx`, `SearchResultsHeader.tsx`, `hooks/use-search-assistance.ts`, and `apps/web/src/app/api/search/assist/route.ts` | Keep one input mounted from typing through results. Explicit Search turns the term into an editable, removable tag when assistance is configured. Keyboard dismissal alone does not create the tag. Stream status and suggestions in the same screen, allow the shopper to cancel an in-flight follow-up, preserve the current results until Apply, and keep catalogue search available if assistance fails or is unconfigured. Scope the question to the current search and use `EXPO_PUBLIC_SEARCH_ASSIST_URL` for the existing endpoint. |
| Refine and sort | `apps/mobile-storefront/components/search/refinements/` and `hooks/use-search-facet-options.ts` | Use catalogue facets for quick filters and preserve active filters. Use small scallops on toolbar chips, larger puzzle edges in the sheets, and rounded removable applied filters. Keep draft filters separate until Apply, show Clear as secondary, and mark the selected sort on the right. |
| Open a result or start comparison | `apps/mobile-storefront/components/search/SearchResultsList.tsx`, `SearchComparisonControls.tsx`, and `components/storefront/product-card/SearchGridProductCard.tsx` | Show the matched condition and price, align prices across each grid row, and give Choose options priority over Compare. Preserve the matched variant link, save and cart behavior, and the existing comparison limit. Exercise mixed titles and metadata, missing media, empty results and pagination errors. |

Local iOS and Android checks exercised the tagged `iphone 14` query, streamed follow-up fixture and explicit application of a ₦600,000 limit. The flow narrowed four results to two. Capture both themes and test keyboard dismissal, the suggestion and active filter on each platform for future changes. This fixture verifies the native interaction and stream protocol. Provider response quality and release-build performance require separate checks.

## Shared and conditional interfaces

| Interface | Where to start | Verify |
| --- | --- | --- |
| Header and footer | `apps/web/src/components/storefront/ogabassey/layout/` and `storefront-layout-utils.ts` in the same theme directory | Theme, logo, search, categories, account, shopping bag, footer links and approved exceptions such as focused checkout. |
| Google reviews in the footer | Ogabassey `redesign/access-store-reviews.tsx` and `/api/google-places/reviews` | Respect the merchant setting and place ID. Scrolling alone should make zero requests. Open, collapse and reopen the panel, check that it reuses the response while mounted, then test retry, Google Maps attribution and merchant changes. |
| Navigation drawer, mobile navigation and bell panel | Ogabassey `layout/` | Open and close, touch, keyboard, focus return, signed-in and guest links, URL prefixes, overlay stacking. The bell links to the Notifications route. |
| Search, filters and compare pickers | Ogabassey `layout/`, `components/`, and catalog route groups | Query changes, suggestions, no matches, mobile sheet, comparison limits and deep links. |
| Cart drawer, toasts, newsletter, consent and chatbot | Ogabassey storefront shell and the shared components it mounts | Consent and chat coordinate with the newsletter and cart. Scoped tests cover focus, Escape, retry, and deferred chat loading. Browser stacking and real viewport checks still need evidence. |
| Delivery, financing and payment dialogs | Commerce route groups and their provider clients | Eligibility, loading, provider handoff, timer expiry, errors and duplicate submission. Exercise only with isolated data or test providers. |
| Loading, route error and missing pages | Storefront root `error.tsx`, `not-found.tsx`, group `loading.tsx` and route-level boundaries | Redesigned locally. Scoped tests cover recovery and shell contracts. A local component fixture verified light and dark at 320px and 1440px, keyboard retry, loading status and recovery links. Integrated HTTP status and indexing behavior remain release checks. |
| Non-HTML endpoints and redirects | Storefront `route.ts` files and trusted host routing | Verify `/account/callback`, `/storefront/[legacySlug]/swap`, `/blog/[...catchAll]`, `/blog/feed.xml`, `/blog/rss.xml`, `/blog/news-sitemap.xml`, `/news-sitemap.xml`, `/sitemap/[id]`, the blog and host sitemap, the host social image, `/blog/[postSlug]/opengraph-image` and `/favicon.ico`. Check tenant, status, content type, canonical destination and cache headers. |

## Build a Baci storefront

Choose the rendering path first. Record the merchant, storefront type, enabled capabilities, source of product and policy facts, approved assets, and platforms in scope.

| Rendering path | Start here | Completion evidence |
| --- | --- | --- |
| Standard or code-customized template | [Template registry](../../apps/web/src/templates/registry.tsx), [storefront layout renderer](<../../apps/web/src/app/(storefront)/[slug]/storefront-layout-renderer.tsx>) and the merchant route groups above | The main journey works with real merchant data under both supported URL forms. The theme uses shared commerce, customer and SEO contracts. |
| Merchant-edited homepage | [Baci builder runbook](../connectors/baci-chatgpt-builder-runbook.md) and [builder runtime](../../apps/web/src/lib/builder-gateway/runtime.ts) | Check the exact draft revision, protected header and footer, real catalogue, narrow and wide previews, and launch requirements. Builder edits use the supported homepage blocks and properties. Review and publication have separate receipts. |
| Custom published experience | [Published manifest](../../apps/web/src/lib/experience/published-manifest.ts), [experience layout switch](../../apps/web/src/components/storefront/experience/experience-layout-switch.tsx) and [experience release runbook](../connectors/experience-release-runbook.md) | Check the route manifest, renderer, semantic and native fallbacks, navigation, cart and checkout handoff, active revision, and unsupported or revoked manifests. |

### End-to-end build checklist

| Build order | Contract and verification |
| --- | --- |
| 1. Merchant setup and routing | Confirm domain or slug, template, publication state, locale, currency, theme and capabilities. Trace [merchant resolution](../../apps/web/src/lib/cached-data.ts) and [store URLs](../../apps/web/src/lib/store-url.ts). Exercise custom host, path prefix, unpublished or unknown merchant, and wrong-tenant denial. |
| 2. Shared shell and navigation | Define logo, typography, theme tokens, search, menus, cart count, footer, system screens and overlays. Test first click, keyboard, focus return, light and dark themes, narrow layouts, and checkout exceptions. |
| 3. Catalogue and product data | Use authoritative category, slug, media, condition, variant, stock, price and policy fields. Bind them through browse, search, filters, sort, comparison, product details and wishlist. Cover empty feeds, missing photos, inactive items, stale variants and crawlable links. |
| 4. Cart through fulfillment | Trace guest and account identity, cart and stock validation, shipping or pickup, taxes and totals, provider eligibility, payment verification, order confirmation, tracking and receipts. Exercise interruptions, duplicates, expired sessions and returns with isolated fixtures from the release candidate. |
| 5. Account and optional services | Verify sign-in return, orders, addresses, settings, receipts and notifications. Add merchant-enabled services such as repair, swap, warranty, reviews or savings with their actual provider, eligibility and failure states. |
| 6. Content and discoverability | Bind policies, company pages, blog and merchant content to approved sources. Test titles, one primary heading, canonical, robots, JSON-LD, social images, indexable URLs, noindex rules, redirects, and sitemap and feed delivery. Compare server and rendered HTML with the current public baseline. |
| 7. Launch and stewardship | Record mobile and desktop visuals, accessible interactions, request errors, LCP and CLS, source revision, isolated commerce results and release approval. Keep preview, CI, merge, publication and public verification receipts distinct. Attach monitoring and rollback ownership. |

For each inventory row, record the entry point, source fields, state changes, fallback and fixture. Mark a capability out of scope with the merchant decision that disables it. An agent should be able to trace a shopper from the homepage to a completed order and through each enabled alternate journey.

### Receipt and invoice card style

Use the [shared receipt and invoice styles](../../packages/shared/src/receipt/receipt-styles.ts) as the visual reference for storefront cards. Transaction summaries, order history, and receipt cards use a warm surface, a clear outline, dashed separators, and aligned figures. Reserve the red offset shadow for a prominent summary. Keep status labels readable in both themes and rely on text alongside colour.

## Expo storefront

| Surface | Entry point | Verification scope |
| --- | --- | --- |
| Ogabassey homepage | [Home tab](<../../apps/mobile-storefront/app/(tabs)/index.tsx>), [screen](../../apps/mobile-storefront/components/home/HomeScreenView.tsx), [feed](../../apps/mobile-storefront/components/home/HomeFeedList.tsx) and [shortcuts](../../apps/mobile-storefront/components/storefront/HomeServiceCards.tsx) | Preserve the restored search-first native Home. Check both themes, logo, menu, cart, scalloped shortcuts, trust line, promotions, categories, stories and the handoff to search. The illustrated intro belongs on web. |
| Product detail | [Product route](<../../apps/mobile-storefront/app/product/[slug].tsx>) and [product controls](../../apps/mobile-storefront/components/product/) | Condition, SIM type and storage use the same pill treatment as web. Exercise thumbnails, colour swatches, unavailable combinations, pricing updates, sticky Add to Cart and the handoff to Cart. |
| Browse, search and compare | Home search, category and product links, search results and comparison | Capture results, empty and loading states. Verify in-stock selection, filters, compare start and product navigation. |
| Cart, checkout and post-purchase | Cart tab, checkout, payment return, order history, order detail, and [order tracking](../../apps/mobile-storefront/app/track-order/index.tsx) | Capture empty and populated cart and checkout states. Verify valid, missing, and expired tracking links. Use synthetic accounts, orders and payment references for actions that change state. |
| Saved items, services and account | Saved tab, wallet and savings, repair, trade-in, IMEI checker, and account settings | Capture both themes and relevant guest and signed-in states. Check shared shell, sheets, form errors and navigation back to the shopping flow. |

## Design and performance evidence

Use one published representative URL for each dynamic route family and record the fixture used for protected or stateful screens. Capture desktop and mobile at least once per theme. Include loading, empty, error and shared overlay states when reachable. Record redirects and non-HTML routes by HTTP status and response type.

Compare live and preview at the same viewport and throttle settings. Keep the captured URL, build revision, LCP, CLS, and the element responsible for any measured shift. Use Lighthouse for repeatable SEO and lab checks, and field data for real-user CWV, including INP. Check the original HTTP response and hydrated DOM separately for title, canonical, description, robots, structured data, the primary heading and essential links. On indexable pages, verify that document metadata is in the head and primary content is in the body. Keep signed-in e-commerce and provider state behind isolated fixtures.

For each release, count storefront requests and transferred bytes on first and repeat visits. Record media CDN traffic separately. Verify that the product preload and displayed image share the same direct media URL. Flag new function calls, image transformations and speculative requests before release. Compare simulated Lighthouse timings with Chrome timings under applied throttling. A faster local script download can change which requests Lighthouse includes before the image paints.

## Keep the map current

1. Before each redesign, find its entry points in the table. Open the route and trace tenant resolution, source fields, mutations, return paths, metadata and shared layout exceptions.
2. Record what changed in the matching row. List newly discovered screens and states immediately. Use a new row when a separate route, modal or provider flow needs its own design or verification.
3. Record evidence in the PR or link it from the row. Include a real route or synthetic fixture, light and dark mobile and desktop captures, the tested loading/empty/error states, and the functional checks. Label preview, integrated verification and production evidence explicitly.
4. Compare the route table against all `page.tsx` and `route.ts` files under the storefront root whenever routes change. Account for callback and alias destinations, metadata files and capability-specific states.
5. For web releases, follow the [storefront visual and performance workflow](../perf/storefront-visual-regression.md) and [production release coordination](../production-release-coordination.md). For iOS or Android, use the [native storefront release gate](../runbooks/storefront-release-gate.md). Record baseline and candidate metadata, performance, and authorization with the release evidence.
