# Baci capabilities and agent access

Reviewed 6 December 2026 against source revision
`4c3aae421d7f26030cb0d624d3bde848634bc0e9`. Re-reviewed after syncing `main` (`10b3586d7e`, Pay on Delivery server preload). Earlier revision `ced8cab29df4be1fc5ec931babe931ebd80a3e0a`. Re-reviewed after syncing `main` (`9155996c3d`, PiggyVest storefront invoice opt-in flag; `10b3586d7e`, Pay on Delivery server preload). Earlier revision `6e8c5b22b80fff58e0e442c053af340094a794b8`. Re-reviewed Pay on Delivery dashboard settings (`apps/web/src/app/dashboard/settings/payments/pay-on-delivery/`) after converting to an async Server Component with parallel settings/brands preload, DashboardAuthGuard preservation, and background revalidation; no agent permissions or production capability status changed. Earlier revision `e6caa4907578d5b9a5ee3fca834878423d386d09`. Re-reviewed after syncing `main` (`433d5d7f64`, storefront-edge snapshot refresh) and hardening legacy config upgrade candidate-ID locking, `resolve_paid_order_checkout_capture` config `FOR SHARE` serialization, `confirm_paid_order_amendment` transaction `FOR SHARE` locking and open-order ledger guard scope, unamended VAT-with-shipping Peppol compliance preservation, and independent legacy-preservation rollout tests. Earlier revision `42432c6f40644a22c0fe92bc6a3881234b350ec6`. Re-reviewed after syncing `main` (`60423b5eef`, Pay with Card / Pay with Bank Transfer checkout split) alongside two-statement `FOR UPDATE` locking before legacy activity checks in `upgrade_active_legacy_paid_order_amendment_configs()` and NULL-safe rollout test assertions. Earlier revision `beae6739737df11d0d6797f107eaacb03f978fa1`. Earlier revision `1e08b59572c46dcc39920bfd4528f23be87ba7da`. Re-reviewed preservation of explicit `enabled = false` kill-switch rows during legacy-pilot upgrades, narrowed paid-order transaction guard lock scope, and explicit boolean materialization on confirmation. Earlier revision `0aa6ea089d60a3fc66cfded2054dfff1228cc437`. Re-reviewed default all-merchant enablement for merchant-recorded paid-order item changes (`effective_paid_order_amendment_config`), safe upgrade of idle paused/legacy pilot rows, per-merchant kill-switch preservation, and checkout independence. Earlier revision `d57b2c7dfea4dde7a9cc3c814e1962ff3b5c7f14`. Re-reviewed restored Paystack customer-fee guard in replacement search, ambiguous tax-basis VAT divergence rejection, atomic unamended paid-order document snapshots across channels, and extracted UI/invoice helper modules. Earlier revision `be3dd04acf21e9c9a5f2779060cc812341cfda13`. Re-reviewed fiscalized/static-PDF eligibility exclusion, provider-refund review locking, condition-offer search filtering, zero-VAT standard rate preservation, overlapping tax-header resolution, historical unamended tax subtotals, pinned payment reads, and legacy inclusive receipt tax-basis inference. Earlier revision `f389cdbcd91c3ee08a6bfaf8c4ab1fe3ac9e985d`. Re-reviewed frozen VAT exemption-reason preservation and Peppol validation on pinned merchant-recorded amendment documents after syncing current main. Earlier revision `d8be6a482065cc5103f5db075b950a9d0b9760ec`. Re-reviewed inclusive VAT extraction through quote, confirmation, and revised invoice. Earlier revision `7f001380f2ae8055b60f974596376e7ad4ffa5a9`. Re-reviewed amendment VAT validation and merchant reference entry. Earlier revision `e8640f295c95d5b340a020d477a77b6020a2529a`. Re-reviewed the same paid-order fallback after syncing current main. Earlier revision `558732c8f2e4f481020cda45f54050c5a3008c61`. Re-reviewed safe fallbacks for unamended invoice originals. Earlier revision `fbda86b7bbb1560f0975353e19748b7db63a6297`. Re-reviewed settlement-family configuration and receipt deduplication across bank evidence and merchant-recorded changes. Earlier revision `ad419e35c25ee7dcb833eca00d156a4fdc97b04d`. Re-reviewed immutable financed orders and net taxable bases on merchant-recorded order changes. Earlier revision `139567a039868e87706d01b68010521153a6808d`. Re-reviewed shared document validation and pinned invoice totals for merchant-recorded order changes. Earlier revision `b9f08fcb8e6448589690e8abfb36a306a4efe419`. Re-reviewed the matched item-change refund guard for fee-bearing Paystack payments and paid-order invoice and recovery validation. Earlier revision `55d8d0d59b54dd7af84fe4ffc44b79942b9d9e74`. Re-reviewed merchant-recorded differences on paid-order replacements and the resulting invoice and receipt snapshots. The staged rehearsal used synthetic records. No agent access or production capability status changed. Previously reviewed against `bd61786eaf4d506ed26fc9e6a64ff16bb361b1c9`. Re-reviewed Pay on Delivery dashboard settings (`apps/web/src/app/dashboard/settings/payments/pay-on-delivery/`) after the single-screen UX redesign and removing duplicate brand/allow-all rows from Exceptions & custom rules; no agent permissions or production capability status changed. Previous revision `be5e0ca28cdac1a5ad695fa021ebd3b3d9f7d200`. Re-reviewed the shared invoice and receipt layout and mobile-admin document classification. No agent permissions or production capability status changed. Previous revision `c81ee82685355112db6fe67c6ef5697f3edd5ea4`. Re-reviewed payment configuration and Pay on Delivery dashboard settings (`apps/web/src/app/dashboard/settings/payments/pay-on-delivery/`) after adding merchant-customizable Pay on Delivery location and shipping-zone rules with Store Pickup bypass; no production capability was promoted and no agent-facing access changed. Previously reviewed against `edc96ef34d3f91febe072bef3187bf121c6e7144`: re-reviewed the full-code storefront MCP source and its Linux runner (`apps/web/tools/experience-runner/linux-runner.ts`) after passing the per-kind compiler output budgets through to the host subprocess. The production installation and activation requirements still apply. Previously reviewed against `1fd2947e2f4969931eabae8c4cef7b89832c5158`. After syncing to main at 3b84a7017f975923ceb5cc88b601503fb59eee5c, re-reviewed the paid-order item replacement capability and current payment configuration / Pay on Delivery eligibility evidence. The Change items pilot remains disabled; no production capability was promoted and no real order or payment was touched. Earlier review against `731a9f68c132a8d7cf53589da452c95e40430be5` covered merchant-customizable Pay on Delivery catalog/subtotal rules and grouped checkout eligibility. Previously reviewed against `7180488cc141d7d32ac595ac5d424a3af0fc322a`: Juicyway crypto payment initialization and verification paths were re-reviewed after extracting `resolveJuicywaySessionAmount`, switching conversion to Juicyway buy rates with CoinGecko fallback, and verifying via `/payment-sessions/{id}`; no unverified capability was promoted and no agent-facing access changed. Previously reviewed against `033974fb8cfd84bc908c132e78bb8e8c5cf896f5`: Mobile-admin invoice and order creation paths (`apps/mobile-admin/hooks/createOrderDetailsReceiptActions.ts`, `apps/mobile-admin/hooks/useNewOrderController.ts`) were re-reviewed after adding optional `billing_company_name` ("Company for Customer") billing display and Nigerian bank suggestions; no unverified capability was promoted and no agent-facing access changed. Previously reviewed against `85cf31ff0bf56c2ad6ba90a89c1cfe83761e3554`: invoice previews and PDFs share the merchant template (`apps/web/src/lib/receipt-pdf-generator.ts`, `apps/mobile-admin/hooks/createOrderDetailsReceiptActions.ts`); no unverified capability was promoted and no agent-facing access changed. Previously reviewed against `f103a696decd2f57346679004b5401e790c08eca`: `llms-markdown-platform.ts` and `pricing-data.ts` were re-reviewed after gating Multi-Branch (2nd+ active branch) to Pro+, Ads OAuth & ROAS analytics to Pro+, and enforcing the 10-product Free limit server-side; no unverified capability was promoted and no agent-facing access changed. Previously reviewed against `d3dbf33eb0a7e825e854689fc1136621b40db5a7`: public platform pricing (`apps/web/src/app/(platform)/pricing/page.tsx`) and `llms-markdown-platform.ts` were re-reviewed after upgrading the `usebaci.com` feature catalog, interactive preview, and pricing matrix; no unverified capability was promoted and no agent-facing access changed. Previously reviewed against `50224cd49ec534f83196a88f5bbf95e1c52c938f`: custom-domain BYOD onboarding and the Cloudflare for SaaS multi-tenant lifecycle (restricted writer boundary, verification refresh, scheduled reconciler, inbound-only `verifying_routing` Edge Config sync, zone-grouped multi-tenant outbox purge, and multi-record connect-domain UI) were re-reviewed alongside existing domain claims. The web order detail page was re-reviewed after adding an Ogabassey-only staff card that requests a one-time bank account number for an unpaid order; no agent-facing capability or access changed. Web checkout `payment-step-availability.ts` (allowing vouchers and store credit with all payment methods when net payable > 0) was re-reviewed alongside payment configuration and the merchant Oxygen admin enablement toggle alongside storefront availability and workflow-start gates. Staff-entered mobile orders were re-reviewed after the delivery-address selection change, rapid street edits, pending Places details and save/quote concurrency checks, following the current-main sync. Current-main customer checkout quote rejection, destination/state matching and stale-quote recovery were also reviewed, alongside the paid partner pickup and parcel-binding evidence and prior expense review. The web order detail, cancellation, and invoice paths were reviewed alongside the feature-gated item replacement flow. The paid-order replacement pilot remains disabled.
The Shopping MCP row was re-reviewed after the misleading link-only
`add_to_cart` alias was retired from the server, discovery card and submission metadata, and again after the
connected cart read tool's description and failure text were reworded (wording only; no claim moved).
The optional Ogabassey guest-credential mode requires the canonical cart bridge and
a cart-only server without guest OAuth. Its first add creates a guest cart and
subsequent operations require the server-issued credential. In this mode the
widget is a catalog, and the conversation tool is the cart writer. The website
handoff copies catalog lines into a separate website cart without sharing grants.
Reopening the same handoff adds nothing. Fresh links after a source edit add
only new or increased quantities. Shoppers can edit previously copied items on
the website. This is source evidence;
production activation and public client credential retention are unverified.
The mobile-admin follow-up queue no longer treats
stale unpaid staff-created orders as abandoned checkouts; their failed or BNPL payments still enter it. The source also categorizes Oxygen follow-ups, places reviews first and includes them in the customer badge; Follow-up reads require customer-view permission, and claims and updates also require customer-edit permission. Removing staff or revoking either permission from the staff member or their role releases their open work and preserves its outcome and date. The claim RPC scopes to orders in the same store so a checkout status change can leave its follow-up actionable. Closed records are read-only. Retained follow-up cards show when an order is BNPL approved, paid, refunded, or cancelled. Follow-up rows name known payment methods and lenders. Follow-up dates are optional. Past dates represent overdue work, and closing clears the date. Agentic checkout session quotes now include
registered-merchant VAT using an exclusive basis; this is source evidence, not deployment or live-flow
proof. Guest OAuth consent and renewable authorization were re-reviewed and tested. Upstream payment
review confirms uncertain DVA outcomes retain their reconciliation claim and checkout eligibility
reflects CredPal retirement.
Oxygen supports local staging and a separately configured, policy-controlled production pilot; production transactions are not yet verified. This is a navigation map, not authorization or proof of
current deployment. Check the current implementation, live tool discovery and
merchant entitlement before calling or claiming a tool.

Baci's positioning is **agent-native commerce infrastructure for African
merchants**: merchant-owned stores, structured discovery, controlled transactions
and business operations. Mission is not a measured outcome or protocol approval.

## Start here during code exploration

- [Reviewed capabilities](baci-capabilities.json): web and mobile-admin claims,
  restrictions and exact source references. `code_evidenced` is not `live`.
- [Evidence maintenance](capability-evidence-workflow.md): freshness, rollout
  proof, pricing checks and scoped Repomix packs. Do not pack environment files,
  private customer data or credentials.
- [Public features](../../apps/web/src/app/(platform)/features/page.tsx) and
  [machine-readable feature mirror](../../apps/web/src/lib/llms-markdown-platform.ts)
  describe capabilities; they do not grant access to execute them.

| Merchant workflow | Web starting point | Mobile-admin starting point |
| --- | --- | --- |
| Buy/connect domains | `apps/web/src/app/dashboard/domains/` | `apps/mobile-admin/app/(admin)/domains/` |
| Jumia integration | `apps/web/src/app/dashboard/channels/` | `apps/mobile-admin/app/(admin)/sales-channels.tsx` |
| Payments | `apps/web/src/app/dashboard/settings/payments/` | Payment configuration screens; verify gateway/country rules |
| Shipping | `apps/web/src/app/dashboard/settings/shipping/` | Order shipment actions; verify provider coverage |
| Orders, invoices, receipts | `apps/web/src/app/dashboard/orders/`, `apps/web/src/lib/invoice-generator.ts` | Order detail and manual-entry flows |
| Staff permissions | `apps/web/src/app/dashboard/staff/` | Staff screens and merchant authorization hooks |
| Catalog/imports | `apps/web/src/components/products/csv-bulk-import-dialog.tsx` | Products and inventory screens |
| Expenses/profit/follow-ups | Refer to reviewed capability source refs | Expenses, analytics and `useFollowUpQueue.ts` |

Always trace UI → validation → identity/permission → business service → RLS
before turning a dashboard action into an agent tool. A button or API filename
does not prove a complete supported workflow.

## Actual agent surfaces: keep the actors separate

| Surface | Evidence | Current boundary |
| --- | --- | --- |
| Shopping MCP | `apps/web/mcp-server/server.ts`, `apps/web/mcp-server/agentic-ucp-tools.ts` | Ogabassey buyer-facing catalog, cart and checkout tools; `OGABASSEY_SLUG` is fixed. Conditional registration depends on runtime configuration. Guest OAuth candidate (`apps/web/mcp-server/guest-oauth-runtime.ts`, `apps/web/mcp-server/guest-oauth-http.ts`, `apps/web/mcp-server/register-connected-cart-read.ts`) binds cart authority to a guest connection without a shopper account. Connected discovery omits the stateless `prepare_storefront_cart_link`; anonymous discovery exposes it. The misleading link-only `add_to_cart` name is retired, so clients with cached tool lists must refresh discovery. Production defaults off. Owner-approved isolated QA has storage and scoped credentials; real browser consent, authenticated discovery and fresh-session cart mutations pass. Conversational ChatGPT add/remove and website handoff into empty Incognito guest checkout pass. Native-app acceptance remains pending. On 2026-10-23 the owner authorized guest OAuth activation only for the new `/submission/mcp` endpoint after clean review and CI; activation and current production readiness must be verified independently of this source map. The original connection and old app configurations must be preserved. The resource URL override is same-origin HTTPS without credentials, query or fragment; path-specific discovery matches that exact resource. Reserved HTTP routes and ambiguous encoded paths are rejected. Consent admission uses a shared resource-scoped 600-per-five-minute budget with bounded backpressure; a separate tenant-wide 2,000 retained-grant ceiling leaves headroom for existing sessions. Initial connected widget adds read the current quantity first. Encrypted 30-second refresh receipts recover a lost rotation response; later reuse still revokes the family. New consent in `apps/web/mcp-server/guest-oauth.ts` and `apps/web/mcp-server/config/guest-oauth-lifetime.ts` enables a refresh-renewed 90-day idle authorization lease. Legacy grants and pending old consents/codes retain their previous deadline. `apps/web/mcp-server/guest-oauth-cart-lifetime.ts` selects a fresh empty cart by CAS after the separate seven-day cart deadline; expired contents are never copied or extended. These renewal changes are source-tested, not yet released. Transport follows the configured resource path, consent tabs use independent cookies, and expired OAuth workers fail readiness. Widget refresh reports connected cart items missing from its catalog. The private cart text-continuation candidate defaults off; activation requires separate owner-approved configuration and live client privacy/retention qualification. Not a multi-tenant Baci admin connector. |
| Merchant storefront protocols | `apps/web/src/app/.well-known/acp.json/route.ts`, `apps/web/src/app/.well-known/ucp/route.ts`, `apps/web/src/lib/agentic/acp-discovery-profile.ts`, `apps/web/src/lib/agentic/ucp-shopping-profile.ts`, `apps/web/src/lib/agentic/checkout.ts`, `apps/web/src/lib/agentic/checkout-session-tax.ts`, `apps/web/src/lib/agentic/agentic-line-tax.ts`, `apps/web/src/lib/agentic/checkout-totals.ts`, `apps/web/src/lib/agentic/ucp-response-adapters.ts` | Merchant-scoped ACP/UCP discovery, catalog, carts, checkout and orders; enabled capabilities/auth/payment readiness apply. A REST interface is not automatically an MCP tool. |
| Browser tools | `apps/web/src/components/storefront/webmcp-storefront-tools-builder.ts` | Browser-bound storefront tools. Inspect current registrations and browser session authority. |
| Merchant connector gateway | `apps/web/src/lib/connector/manifest.ts`, `apps/web/tools/connector-gateway/` | R0 manifest names (version `r0.4`, data-only, no routes) for four read-only tools planned for the R1 pilot: `orders.list`, `orders.get`, `inventory.levels`, `analytics.summary`. The gateway implementation — scoped owner grants, branch selection, tool-time permission checks and revocation — lives in `apps/web/tools/connector-gateway/`, but the R1 pilot runtime is unverified; do not treat these tools as pilot-callable. REST/OpenAPI, not a ChatGPT MCP server. |
| Store-builder ChatGPT integration | Full-code MCP build/private-preview source exists; production composition uninstalled/disabled | See the [production composition](../../apps/web/src/lib/experience/production-integration.ts) and [qualification package](../connectors/experience-runner-delivery-qualification.md). Local synthetic proof is not deployed ChatGPT access. Publication, host qualification, auth/RLS and private-apply/performance gates remain separate. Domain purchases and Jumia writes are not implied. |

The storefront support-chat health check probes catalog and conversation paths.
For Ogabassey it also checks tenant and catalog-lookup response markers. A
passing probe does not establish deployment or transaction readiness.

The merchant connector's runtime and revision must be freshly verified before
use. Older R0 notes advertise unavailable inventory/analytics operations; current
R1 source exists, but source alone does not prove the deployed gateway version.

## Next connector implementation slice (planned, not shipped here)

Use one multi-tenant merchant connector, separate from the shopping MCP. Build
focused tool groups over existing authoritative business services:

1. Read-only capability discovery and merchant readiness. Return only entitled
   workflows, explicit unavailable reasons and supported next actions.
2. Storefront draft creation/read/update; keep publish a separate approved action.
3. Catalog, inventory, orders, shipping, domains and marketplace reads. Add
   staged writes only after exact permission, idempotency and audit coverage.
4. Purchases, payment changes, fulfillment and publishing require Baci-owned
   approval proof; do not rely on a model's claim of consent. Domain checkout
   should hand off to the approved payment flow, not let a tool invent charges.

Tool schemas/descriptions must include actor, tenant, inputs, outputs, scopes,
read/write semantics, retry behavior and safe error/unavailable states. Filter
discovery by permission, and enforce authorization again at invocation. Never
replace user-scoped RLS with a service-role client to expose more features.

Validate tool discovery, cross-tenant denial, role restrictions, revocation,
stale approvals, duplicate writes and failure recovery in a disposable test
environment. Public metadata must not disclose source paths, credentials or
merchant-private data. Connector registration/submission and provider approval
remain separate release gates.

## Official design references

- [OpenAI: define focused tools](https://developers.openai.com/plugins/plan/tools)
- [Shopify agentic commerce](https://shopify.dev/docs/agents)
- [Shopify Storefront MCP migration](https://shopify.dev/docs/apps/build/storefront-mcp)
- [ACP](https://developers.openai.com/commerce)
- [UCP](https://ucp.dev/)

These describe external contracts, not evidence of Baci certification, partner
admission or cross-platform availability.
