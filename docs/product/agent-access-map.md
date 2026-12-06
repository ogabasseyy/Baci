# Baci capabilities and agent access

Reviewed 6 December 2026 against source revision
`63811c49bbe136bde00c3b8e2c48af6fab9d0ddb` (synced with `main`). Re-reviewed mobile Admin shipping navigation, keyboard layout (zeroing scroll footerHeight while the iOS keyboard accessory replaces the footer and noting Android lifts `footer` via `KeyboardAwareModalContainer`), keeping saved recipient names and phones separate from buyer details (including clearing them on locality, country, postal, and pin edits via `apply-customer-delivery-address-update.ts` and component wiring in `NewOrderCustomerDeliveryAddress.tsx`, falling back to the order phone only on legacy saved addresses or blank new-order `deliveryPhone` entries while requiring the saved address's own local phone on state-only preview review), ignoring non-string saved phones while sanitizing saved country and postal fields (carrying `postal_code` through `useGiglSavedDeliveryAddress.ts` as `postalCode`) and validating finite submit-time coordinates, isolating customer saved-address fetches into `fetch-customer-saved-addresses.ts` and withholding stale cached addresses while refreshing, guarding non-string city/state/country/phone/postalCode metadata on initial GIG addresses (`order-shipment.ts`) and canonicalizing `address_line1`/`street`, `postal_code`, and `country_code` into canonical camel-case fields before automatic bound quotes (`useOrderGiglQuoteRequester.ts`), blocking navigation during both manual address saves and saved-address confirmations, sharing the explicit-foreign-country check across GIGL hooks and save planning, scoping quote signatures, preview cache keys, and bound-quote identities by normalized country and `postalCode` metadata, keeping destination country metadata synchronized across saved addresses, unrestricted GIGL Places selections (forwarding parsed `postalCode` into the selected place, draft, receiver, and saved `shipping_address` while stripping it from strict preview overrides), and manual destination edits (exposing an explicit Shipping country selector in `ShipmentFlowGiglCountryField.tsx`, clearing stale `postalCode`/`postal_code` aliases and stale pins when destination or country metadata changes without a replacement postcode including selecting Nigeria over an unclassified foreign address—and also persisting explicitly cleared `postalCode` inputs via `order-gigl-shipping-state.ts` and `order-gigl-address-save-plan.ts` while resetting the postal input latch on country selection in `ShipmentFlowGiglAddress.tsx`—, requiring explicit country or recognized Nigerian state confirmation before quoting—including both countryless Places selections, conflicting country and country-code pairs via `has-conflicting-order-gigl-country.ts` and `order-gigl-country-confirmation.ts`, and manual non-Nigerian state entries in `useOrderGiglAddressEditor.ts` and `get-order-gigl-address-save-error.ts`, blocking automatic initial/refresh quote requests in `useOrderGiglShipping.ts` when confirmation is needed, exposing manual `postalCode` entry in `ShipmentFlowGiglAddress.tsx`, and always requiring explicit country confirmation when an address carries explicit foreign metadata even on a Nigerian state name—with backend international classification in `apps/web/src/lib/shipping/build-order-gigl-quote-request.ts` on `main`), same-code country updates, and explicit state changes to Nigerian destinations while preserving explicit foreign countries on street edits, hiding quote refresh during active address edits and in-flight wallet funding/polling in `ShipmentFlowGiglMethod.tsx`, keeping the truncated destination row tap-to-expand via an accessible button for hidden locality details, country, postal code (`format-order-gigl-destination.ts`), and expanded recipient phone display, suppressing auto-preview against explicit foreign stored orders, blocking Android hardware back during identifier save, and saving identifiers in Step 1 before shipment, alongside updated BVN verification, receipt preview transaction normalization, mobile-storefront Oxygen auth recovery, and default merchant-recorded paid-order amendment rollout merged from `main`. Create Order waits for the selected customer's saved-address lookup when the order uses that address, whereas Edit Order skips automatic saved-address replacement because its endpoint cannot replace full destination metadata safely. Carrier requirements and the existing shipment completion rules still apply.

Earlier `main` revision `4574804c77531db5d7651af13319a079e4e98f04`. Re-reviewed after syncing `main` (`988f032aa7`, mobile receipt preview + Oxygen auth) and keeping unamended VAT-inclusive and missing-exemption-reason invoices unpinned for Peppol compliance, guarding bound pending/processing Paystack checkouts during legacy upgrades, serializing `record_verified_paystack_cancellation_refund_v1` with `baci_order_payment`, and using NULL-safe disabled-search assertions. Earlier `main` revision `ab229d077843f0f1ee32411de2fae71a0bc506da` covered BVN partial match and retry guards; `e6caa4907578d5b9a5ee3fca834878423d386d09`..`0aa6ea089d60a3fc66cfded2054dfff1228cc437` covered default all-merchant enablement for merchant-recorded paid-order item changes (`effective_paid_order_amendment_config`), safe upgrade of idle paused/legacy pilot rows, per-merchant kill-switch preservation, and checkout independence.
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
