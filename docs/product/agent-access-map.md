# Baci capabilities and agent access

Reviewed 19 December 2026 against source revision
`6eda424dce28faccb9158b5199d4e23c7fcc3be4`. Reviewed structured Business Hub specs.

Previously reviewed 19 December 2026 against source revision
`f6055af16b669063be51959b375ebe4788b2ade3`. Owner-scoped private draft reads expose
declared SDK capabilities and packages. Guarded edits can explicitly add
supported capabilities for the requested feature. Existing merchant and
grant checks still apply. Synthetic preview changes require hosted retesting.

Previously reviewed 18 December 2026 against source revision
`79a85786e73194515e67bec21a2b879c096cdd97`. Rechecked Jumia shop selection
in Channels and Products, saved submission recovery, and the 2 MiB batch
confirmation limit. No new agent access or production activation.

Previously reviewed 18 December 2026 against source revision
`4f56ccf8f30cb75b9eb0174b4ae0c9476451e4aa`. The Antigravity plugin uses the private builder tools.
Only the configured synthetic owner can connect. Native generation and listing remain unverified.

Previously reviewed 17 December 2026 against source revision
`79702694d0a788916cdb7d58d050b638aabd4ac9`. Muse pilot access tokens last
one hour. The broker keeps Muse sign-in separate from the previous owner's
browser session. Live portal validation remains pending.

Previously reviewed 17 December 2026 against source revision
`962a0fe67ef2f24426d6cf24f5ee8950a35321e7`. Business Hub search eligibility includes Ogabassey in Nigeria with NGN pricing. Saved preview links keep search disabled. Other Nigerian merchants remain preview-only. Import success and product visibility are unverified. No agent permissions changed.

Previously reviewed 17 December 2026 against source revision
`2dac85b83ddfa5b083077147ee3396e6f309073a`. Re-reviewed Jumia connection
management, order sync, and legacy catalog import and unbatched export
retirement. Web Channels and Products can review and stage source-only Gaming
batch intents for eligible exact Nigeria shop bindings; shared OAuth bindings
do not qualify. This does not send a provider feed. Stock updates and manual
price dispatch remain disabled in Baci. No agent tool access or live activation
is established.

Previously reviewed 17 December 2026 against source revision
`863976a30181a19823bd59e7dec7a381a5d41a52`. The [private storefront builder](../../apps/web/tools/builder-auth/provider.ts) accepts Muse as a separate PKCE client with three exact callbacks. [Signed onboarding](../../apps/web/src/app/auth/builder-oauth/onboarding-intent.ts) identifies the requesting app. The MCP tools and publication restrictions are unchanged. Live Muse validation and listing approval remain unverified.

Previously reviewed 17 December 2026 against source revision
`2173db3e63c7707f343f67be8f9592877bc81a2c`. Re-reviewed Jumia saved submission history and recovery in
Products and Channels. Authorized staff can read saved history, cancel
definitely unsent work and retry eligible duplicate checks without shortening
provider backoff. Saved creation outcomes are separate from current lifecycle
observations. Provider history refresh, the saved lifecycle observation backend
and protected reconciliation remain unbound in production. This review does
not grant agent access or verify deployment.

Previously reviewed 17 December 2026 against source revision
`aa942e150c3571d8f4d0aec688b68f2e02203b1c`. The [gzip download](../../apps/web/src/app/feeds/openai-products.jsonl.gz/route.ts) uses the existing Business Hub merchant and market checks. The dashboard links to a compressed JSONL file. Unconfirmed markets retain discovery-disabled previews. OpenAI determines import eligibility.

Previously reviewed 17 December 2026 against source revision
`f412fadbdc59996cb6e634cd8fb12a01187c4a48`. The [public feed handler](../../apps/web/src/app/feeds/openai-feed-response.ts) requires the merchant ID in the subscription to match the published storefront on the requested host. Non-US or non-USD stores only have a discovery-disabled preview. No checkout or write access is granted.

Previously reviewed 17 December 2026 against source revision
`2d1ec8a0774ba8e0914cb1319db75f3b6dad8065`. Jumia connection management remains available
in web and mobile admin. The web dashboard retains order sync and product export,
but no longer offers integration-wide stock updates. Manual price dispatch is
disabled. This review does not grant agent access or verify a deployment.

Previously reviewed 17 December 2026 against source revision
`e690152739b8dd68d73dd339676096a396c83a2d`. The private mobile route can forward inspect, preview and save for one explicitly enabled merchant. This does not enable publication or establish production activation.

Previously reviewed 17 December 2026 against source revision
`4cf8d784af35b48cc2d0cb30093b06b793ee202c`. The [builder guidance](../../apps/web/src/lib/experience/tool-dispatcher.ts) now covers mobile layout, truthful empty states and merchant-approved media. Tool access and private preview limits are unchanged.

Previously reviewed 16 December 2026 against source revision
`bfaf8fd748bd76784a4eb96dd6347c7e5432c78e`. Re-reviewed after updating `agent_auth` discovery metadata to WorkOS `auth.md` v0.2 keys (`skill`, `identity_endpoint`, `claim_endpoint`), adding explicit `required: []` arrays on public read-only `/api/mcp` tool schemas, supporting merchant authority `sameAs` profiles (with Wikipedia slash/space normalization, full-title brand matching, `update_merchant_social_media` DB allowlist extension, and preserving omitted authority profiles when clearing legacy social fields), and syncing `origin/main` (`0c72fabfc4`); no change to authentication policy, permissions, or agent write access.

Previously reviewed 16 December 2026 against source revision
`2da25afb549909c1973d6af72e87c53efb8ea365`. Source review of the opt-in mobile editor, private draft capture and permission-checked template uploads. Template subpages remain draft-only. This does not establish public rollout or publication.

Previously reviewed 16 December 2026 against source revision
`906e18b210fb3421c65526610eb2c54f2cf16180`. Re-reviewed after extracting MCP `get_store_info` copy into `apps/web/mcp-server/store-info.ts` (adding public `/repairs`, `/swap`, `/imei-check`, and `/about` links to the `general` topic) and syncing `origin/main`; no change to MCP permissions, authentication, or agent write access.

Previously reviewed 16 December 2026 against source revision
`b6ca51bb35f07ac2836be7af51b58874bac8e679`. Reviewed the builder OAuth form-post response for the registered ChatGPT callback. Only the pinned provider script can submit that form. This source check does not establish portal authorization, publication or availability.

Previously reviewed 15 December 2026 against source revision
`439683ed15531ff22da08979938de5abcba4a7d0`. Verified the source paths for opt-in self-service enrollment, signed email approval, owner-specific private allocations and reconnect. Live activation remains unverified. See [auth-service](../../apps/web/tools/builder-pilot/auth-service.ts), [verifier-target](../../apps/web/tools/builder-pilot/runtime/verifier-target.ts), [approve-builder-onboarding](../../apps/web/src/app/auth/builder-oauth/start/approve-builder-onboarding.ts), [onboarding-receipt](../../apps/web/tools/builder-auth/onboarding-receipt.ts).

Previously reviewed 15 December 2026 against source revision
`6d21685f2b0ba1215ff18f6a8ef7fb84d4ec00f0`. Rechecked single-route browser proof grouping and early rejection of incomplete captures. Both parent origins, both viewport widths and both verification passes remain required. No change to pilot eligibility, tools or publication authority.

Previously reviewed 15 December 2026 against source revision
`12e379f3522510e79336c8c7436e7b9e952984a8`. Rechecked transient binding probes and explicit pilot account switching after failed preview launch against main including Assurance. No change to permissions or merchant eligibility.

Previously reviewed 15 December 2026 against source revision
`116d22557a090c8723304ee2424af2d812b41c2d`. Re-reviewed after requiring Vault HMAC server attestation for `fail_merchant_insurance_claim`, removing direct authenticated failure transitions on `order_insurance_policies`, and syncing `origin/main` (`1747113721`); no production capability promotion or agent access change.

Previously reviewed 15 December 2026 against source revision
`4bda5da944a76c93f0610e5262d7475a6140da95`. Re-reviewed after preserving category metadata during shared-cart hydration, routing protective accessory upsells through `useCart().addToCart`, and syncing `origin/main` (`93a65bc26a`); no production capability promotion or agent access change.

Previously reviewed 15 December 2026 against source revision
`6908bce27f5d99ab965018e22338aaf073e64993`. Re-reviewed after splitting expanded webhook and insurance test suites below 300 lines, syncing `origin/main` (`e7faae33c4`), and refreshing the storefront edge inventory snapshot; no production capability promotion or agent access change.

Previously reviewed 15 December 2026 against source revision
`517acb5186e31794d957dbda4aa103aab627cead`. The pilot can opt in to a separate local Codex OAuth client with a loopback callback for the existing synthetic owner. The hosted ChatGPT callback remains separate.
The private storefront builder can recover the saved draft and its latest job.

Previously reviewed 14 December 2026 against source revision
`8a7dbd9fd397048fbc83ef8f82f1d0a72ecef32d`. Re-reviewed after extracting `reconcilePolicySchema` into `src/schemas/insurance-reconcile.ts` with colocated tests and syncing `main` (`1e70e602b5`); no production capability promotion or agent access change.

Previously reviewed 14 December 2026 against source revision
`033e2dc2f43d9b2e418f649f68ccc6f2c88a8738`. Re-reviewed after revalidating delegated shared-cart assurance, adding GIGL deferred-activation reminders, exposing customer processing-activation status reconcile, and syncing `main` (`626c8e13ae`); no production capability promotion or agent access change.

Previously reviewed 14 December 2026 against source revision
`5d6103423cd9ddb46323bca20efabd902452e4f5`. Re-reviewed after reclaiming failed merchant insurance attempts with distinct retry references, extracting `resumeExistingMerchantPurchase`, and syncing `main` (`98af8f281a`); no production capability promotion or agent access change.

Previously reviewed 14 December 2026 against source revision
`6f1990d3949d73af3c739ddc5dd01a7cdc08e274`. Re-reviewed after merging `main` (`4c07da5861`) and completing assurance negotiation, `/insurance/sdk-claim` proxy passthrough, and activation error test fixes; no production capability promotion or agent access change.

Previously reviewed 14 December 2026 against source revision
`da74c033ed2ab80358c7a55fd91f4e8bf2b3ccd8`. Re-reviewed after preserving post-initiation assurance reservations, keeping expired policies with ongoing claims actionable, matching shared-cart splitting on mobile, passing through `/insurance/sdk-claim` across custom domains and subdomains, and syncing `main`; no production capability promotion or agent access change.
Source reads and edits use separate tools. Both retain owner authoring permissions.
Clients must refresh discovery before editing. The signed-in preview can reuse an eligible
owner's Baci session in the same browser when the original build grant is live.
The pilot redeems a short-lived ticket against that grant. This review covers source only.
Additional builder references include `apps/web/src/lib/experience/current-draft.ts`, `apps/web/src/lib/experience/tool-policy.ts`, `apps/web/src/app/auth/builder-oauth/preview-session/route.ts`, `apps/web/src/app/api/builder-experience/preview/route.ts`.

Previously reviewed 14 December 2026 against source revision
`b35b801f2b52382f7849ad6a241217e9ad450d71`. Re-reviewed after claiming merchant insurance slots pre-purchase, including metadata-incomplete active policies in legacy sync, extracting insurance config helpers from `env.ts`, adding server component tests, and syncing `main`; no production capability promotion or agent access change.

Previously reviewed 14 December 2026 against source revision
`98975f07663bda660ba46f98c597660cc383fa03`. Re-reviewed after recovering webhook-activated assurance metadata on retry, extracting `useAssuranceOptOut` from `CartSidebar` and `CartPage`, selecting assurance fields in paid-order queries, and syncing `main`; no production capability promotion or agent access change.

Previously reviewed 14 December 2026 against source revision
`d064bbcd06aa82f86f28f4f02f3d4bb55b0e3900`. Re-reviewed after extracting dashboard `ConfirmInsuranceFormFields`, sharing protective accessory selection in `@baci/shared/insurance`, preserving selected `policyId` in policy detail links, and checking assurance eligibility against effective negotiated prices; no production capability promotion or agent access change.

Previously reviewed 14 December 2026 against source revision
`2ea878044b732a3ec3bd42ecfc744406f76c0685`. Re-reviewed after extracting dashboard `OrderAssuranceCard`, opening mobile assurance PDF certificates externally via `Linking.openURL`, and syncing `main`; no production capability promotion or agent access change.

Previously reviewed 14 December 2026 against source revision
`87c8c932b1fd36d8051a90cf28ab105eeeb24135`. Re-reviewed after syncing `main`
and hardening Ogabassey Assurance activation, webhooks, granular RLS, legacy sync/notify, and mobile WebView fallback claims; no production capability promotion or agent access change.

Previously reviewed 13 December 2026 against source revision
`8c4df98a7ec0777b439a2922459c1fd1fff1fdf7`. Rechecked Ogabassey homepage and Santa Savings social cards.
The existing merchant checks, title length limits and agent access remain unchanged.
This review makes no production rollout claim.

Previously reviewed 13 December 2026 against source revision
`ba3e1fdc1e484e6032e471dc5ec87a85e412c7aa`. Rechecked the builder consent and private preview screens.
Account linking retains the owner check, restart instructions and the option to decline.
Store authorization shows the verified business name when available and describes
the requested draft permissions. The preview retains its simulated commerce notice.
No new permissions or publication capabilities were added.

Previously reviewed 13 December 2026 against source revision
`18a8ee6a5ac1813f5e0f28ddb0ee616ce71a25d4`. Re-reviewed after explicit platform marketing `.md` mirrors (`/index.html.md`, `/features.md`, `/onboarding.md`, `/pricing.md`) and `apps/web/src/lib/proxy/platform-markdown-routing.ts` began sending `X-Robots-Tag: noindex, noarchive`, an HTTP `rel="canonical"` `Link` to the platform HTML page, and `Vary: Accept, x-baci-markdown-mirror` so shared caches stay partitioned from indexable negotiated `Accept: text/markdown` responses; no unverified capability was promoted and no production rollout status changed.

Previously reviewed 13 December 2026 against source revision
`61ba0aeaee3bf28d5a7ea4598a110a861bb9bbb6`. Re-reviewed after explicit storefront `.md` markdown mirrors (`apps/web/src/app/api/llm/[...segments]/route.ts`, `apps/web/src/lib/proxy/machine-responses.ts`) began sending `X-Robots-Tag: noindex, noarchive` and an HTTP `rel="canonical"` `Link` to the HTML page, while negotiated `Accept: text/markdown` responses stay indexable; no unverified capability was promoted and no production rollout status changed.

Previously reviewed 13 December 2026 against source revision
`c4496147a2a3c505a606c35ec063d9bc167df59b`. The category pagination rewrite applies
to later listing pages on Ogabassey. The internal listing route only serves HTML.
The existing Vary policy, API and MCP routes, and discovery rules are unchanged.
This review makes no production rollout claim.

Previously reviewed 12 December 2026 against source revision
`7866b217f4208673f521e58ae1c01479386c5ae6`. The [pilot issuer](../../apps/web/tools/builder-auth/provider.ts)
allows the pinned client to renew its read and write grant with or without
OpenID identity. Store ownership, audience and revocation checks still apply.
The [consent page](../../apps/web/src/app/auth/builder-oauth/authorize/builder-oauth-consent.tsx)
offers restart instructions when the signed-in session cannot continue.
[Source reads](../../apps/web/src/lib/experience/source-service.ts) return
the artifact digest for exact-version edits. The [authoring guidance](../../apps/web/src/lib/experience/tool-dispatcher.ts)
uses imported stylesheets in place of style elements. The [capture worker](../../apps/web/tests/experience-browser/checkpoint-b-worker.ts)
decodes HTML images and accepts inline SVG illustrations with image roles.
The tool list and private merchant limits remain unchanged. Hosted verification
is separate.

Previously reviewed 12 December 2026 against source revision
`c63097446ae17a8dd1434410271196f36095dcb5`. The [developer guide](../../apps/web/src/app/(platform)/developers/partner-api.tsx)
describes merchant-scoped catalog reads, quotes, order submission, invoice
installments and tracking. The public contract grants no API permissions.
Merchant approval and credential scopes still govern order access.

Previously reviewed 12 December 2026 against source revision
`a70d5c8863bfcb8d1af106ea4c84c9e87eae3f1f`. The [pilot runner](../../apps/web/tools/builder-pilot/runtime/runner.ts)
allows 60 seconds for browser captures. The [offline worker](../../apps/web/tests/experience-browser/checkpoint-b-worker.ts)
shares 15 seconds between navigation and the first visible heading on virtual HTTPS
verification runs. Later actions keep six seconds. The [signed transport](../../apps/web/tools/experience-runner/runner-transport.ts)
retains its 75-second limit. The browser matrix, sandbox resource limits,
merchant permissions and private pilot scope are unchanged.

Reviewed 12 December 2026 against source revision
`2bc83048f2e680ebc5cc19b3e1d24c394f2b7e07`. The [pilot handoff](../../apps/web/tools/builder-pilot/build-handoff.ts)
waits for a confirmed claim before returning a running operation. Poll
`get_experience_operation` for the [owner-scoped result](../../apps/web/src/lib/experience/build-service.ts).
The [dispatcher](../../apps/web/src/lib/experience/tool-dispatcher.ts) can include
sanitized diagnostics for a failed job while retained. This changes no tool
permissions or public availability.

Reviewed 12 December 2026 against source revision
`168131e1bbb7ab2e634cdd4f50df15784cf5ce50`. Rechecked the merged merchant order summary showing paid percentage and outstanding balance for partner invoices. Shipping remains a manual merchant decision. Live activation requires separate verification.

Previously reviewed 12 December 2026 against source revision
`6dfe5e2776c78ffbae1eb7a9fd18f7344536978d`. Re-reviewed Jumia dashboard
connection feedback and the existing order-sync and product-export routes.
The retained manual quota transport and the replacement automatic order and
stock job remain disabled. No agent access or production capability status changed.
The prior Jumia review was against `325860868f63f0f0d23cebd7a768cd142ba11867`.

Reviewed 11 December 2026 against source revision
`ee0069c1f3403899cbd4ff1c2bd88129876d5185`. Re-reviewed after adding IETF `RateLimit-*` and `Api-Version` headers plus deprecation/sunset metadata across OpenAPI and `/api/agentic/*` routes, adding the platform-only `/developers` portal (`apps/web/src/app/(platform)/developers/page.tsx`), and introducing the multi-tenant, read-only, RLS-safe public Streamable HTTP MCP endpoint (`apps/web/src/app/api/mcp/route.ts`, `apps/web/src/app/.well-known/mcp.json/route.ts`, `apps/web/src/app/.well-known/mcp/route.ts`) with fail-closed storefront discovery gating across `OPTIONS`/`GET`/`POST` and strict MCP `2025-06-18` Origin/Accept/protocol-version validation; no unverified capability was promoted and no production rollout status changed. Earlier revision `ebe3644ef23a5d1ccd2faace265fd43c4b4c9d48`. Re-reviewed after syncing `origin/main` (`f8601b8af7`, PR #4733 search CSS scoping, search LCP preload, and eager-Zod removal) and refreshing the storefront edge inventory snapshot; no unverified capability was promoted and no production rollout status changed. Earlier revision `7c7ffda6241d23013c2b3fe6e7742578b81071fa`. Re-reviewed after Round 41–42 fixes (switched `apps/web/src/app/feeds/agent-repairs.jsonl/route.ts` and `apps/web/src/app/feeds/openai-feed-response.ts` 200 and 500 responses to `no-store` headers for immediate agent-discovery opt-out, aligned brand text caps on Unicode code points across `packages/shared/src/lib/storefront-brand-settings.ts` and `packages/shared/src/schemas/storefront-brand-settings.ts`, enforced `https:` canonical origins on non-localhost hosts in `apps/web/src/app/api/llm/[...segments]/route.ts`, rejected inactive parent categories in `apps/web/src/app/(storefront)/[slug]/(catalog)/(listing)/[category]/graphics/[graphicsSlug]/load-gaming-graphics-hub.ts` before headers flush, and capped legacy `site_title` homepage titles at 60 characters without ellipsis in `apps/web/src/app/(storefront)/[slug]/(home)/page-metadata.ts`); no unverified capability was promoted and no production rollout status changed. Earlier revision `3cf743666349b9894d10135db8090afc6421eb54`. Re-reviewed after Round 36–40 fixes (moved server discovery response helpers out of `apps/web/src/lib/storefront-brand-settings.ts` into `apps/web/src/lib/agentic/storefront-agent-discovery-response.ts`, gated `apps/web/src/app/feeds/openai-feed-response.ts` and `apps/web/src/app/feeds/agent-repairs.jsonl/route.ts` on published status and `allow_agent_discovery`, enforced `https:` in `apps/web/src/lib/storefront-host.ts`, added `BEFORE INSERT` guard and in-RPC brand-settings normalization in `supabase/migrations/20261207120000_storefront_brand_voice_and_seo_settings.sql`, and removed HTML entity escaping from `apps/web/src/lib/local-business-schema.ts`); no unverified capability was promoted and no production rollout status changed. Earlier revision `36417967a93603aa0dd0d847303f6757453c5325`. Re-reviewed after syncing `origin/main` (`75075d8bbb`, best-sellers sort column and telemetry hardening) and resolving Round 34–35 fixes (removed HTML entity double-escaping in `apps/web/src/lib/storefront-postal-address.ts`, removed personal contact fallbacks and threaded merchant country in `apps/web/src/app/(storefront)/[slug]/storefront-page-content.tsx`, and revoked `service_role` execute privilege on `private.update_merchant_identity_settings_impl`); no unverified capability was promoted and no production rollout status changed. Earlier revision `315ab2a5005319746d17e126723c10825f598c53`. Re-reviewed after Round 33 fixes (guarded preview and platform hosts fail-closed on `apps/web/src/app/.well-known/acp.json/route.ts` and `apps/web/src/app/agent-commerce.json/route.ts` via `isPlatformAgentHost`, and disambiguated camera `Resolution` spec keys); no unverified capability was promoted and no production rollout status changed. Earlier revision `f5deea06c7a0dfc36f22e3221c938db0c1d96895`. Re-reviewed after syncing `origin/main` (`6f1064193c`, Paystack unbound customer surcharge guard) and resolving Round 27 fixes (extracted `apps/web/src/components/storefront/ogabassey/components/EngineProductGridEmptyState.tsx` and preserved `http:` protocol for `*.localhost` tenant hosts in `apps/web/src/lib/llms.ts`); no unverified capability was promoted and no production rollout status changed. Earlier revision `ea4d237e94dd5386d325bf0b0bf254bbb04abcaa`. Re-reviewed after Round 26 fixes (reconciled unchanged profile form fields after in-flight saves via per-field revision tracking in `settings-form-contents.tsx` and `storefront-profile-values.ts`, routed transient merchant lookup failures in `apps/web/src/app/.well-known/acp.json/route.ts`, `apps/web/src/app/.well-known/ucp/route.ts`, and `apps/web/src/app/agent-commerce.json/route.ts` through retryable 503 `buildAgentDiscoveryUnavailableResponse`, and unified UCP platform-host detection on `isPlatformAgentHost` for preview and localhost hosts); no unverified capability was promoted and no production rollout status changed. Earlier revision `a920309b9098c56ef731c5e3dc535e380a647746`. Re-reviewed after Round 25 fixes (section-aware `Selfie Camera` vs `Main Camera` `Video` JSON-LD spec resolution, category validation on `/api/llm/[...segments]` product markdown routes, unified `getAgentRequestHostname`/`getAgentRequestPort` origin derivation in `llms.ts`, explicit `/api/llm/[...segments]` markdown-negotiability allowlist, country-extracted city/state postal-address guard, and refreshed storefront edge inventory snapshot); no unverified capability was promoted and no production rollout status changed. Earlier revision `0249ab92cc27d6357253c63eee7e341f15abd0a0`. Re-reviewed after syncing `origin/main` (`7ed0e3dc15`, device grading failover and Zoho/preflight resilience) and refreshing the storefront edge inventory snapshot; no unverified capability was promoted and no production rollout status changed. Earlier revision `e1f7c921e40c887d94b0c07aa9cb08842526ac76`. Re-reviewed after Round 22–23 fixes (removed global `Vary: Accept` from `next.config.ts`, enforced strictly platform-only Vercel preview discovery, switched `storefront_brand_settings` auditing to presence-only, fixed JSON `null` clear in `update_merchant_identity_settings_impl`, guarded undefined `brandSettings` drafts in `save-settings.ts`, excluded `MAIN_APP_ROUTES` such as `/dashboard` and `/staff` from platform markdown slug rewrites, and refreshed storefront edge inventory snapshot); no unverified capability was promoted and no production rollout status changed. Earlier revision `cbd076e6b51eeb7ceb69c5da542cdbbd4c0d3da7`. Re-reviewed after syncing `origin/main` (`f998751331`, Oxygen BVN/polling recovery) and resolving Round 21 review findings (extracted `platform-markdown-routing.ts`, case-insensitive `.md`/`.MD` + GET/HEAD gating, canonical normalized `Host` origin in `/api/llm/[...segments]`, section-aware Display vs Body `Protection` spec deduplication, in-flight Twitter social-draft merge, explicit static `CREATE OR REPLACE FUNCTION` branches in the brand-settings migration, and refreshed storefront edge inventory snapshot); no unverified capability was promoted and no production rollout status changed. Earlier revision `125d2962cfc9b3e62d41c063803f75f894067421`. Re-reviewed after syncing `origin/main` (`800304f7be`, checkout quote hydration and shipping recovery) and guarding platform explicit `.md` segments, returning retryable 503 responses on transient storefront discovery lookup failures across all seven discovery routes, and applying RFC 9110 `Accept` q-value matching in `llms.ts`; no unverified capability was promoted and no production rollout status changed. Earlier revision `b636dc9d87b56c7d9d3271bf7d9af805c85f01b6`. Re-reviewed after syncing `origin/main` (`01d21e37aa`, PDP brand-hub pool query), revoking direct authenticated column SELECT on `storefront_brand_settings` in favor of settings-gated `get_user_merchant_context()` RPC reads, and binding `/api/llm/[...segments]` path slugs to the authoritative request `Host`; no unverified capability was promoted and no production rollout status changed. Earlier revision `4d88ad63149ee3786e30ae08a9e3c4f92355b912`. Re-reviewed after syncing `origin/main` (`8bdf4b4973`, mobile-storefront Android Custom Tabs / PostHog guard) and hardening `storefront_brand_settings` write guards, fail-closed discovery normalization, explicit `.md` path/query guards, and MCP no-request 404; no unverified capability was promoted and no production rollout status changed. Earlier revision `38ef06e21872a0d443fb62d50aadedccb9b9f32b`. Re-reviewed merchant storefront ACP/UCP discovery routes (`apps/web/src/app/.well-known/acp.json/route.ts`, `apps/web/src/app/.well-known/ucp/route.ts`) after adding explicit no-store headers on every non-success response (400/404/500) alongside published-storefront and `storefront_brand_settings.allow_agent_discovery` opt-out gating; no unverified capability was promoted and no production rollout status changed. Earlier revision `6367cf4a4e338f57dc14b12104ddd524e85413f8`. Re-reviewed merchant storefront ACP/UCP discovery routes (`apps/web/src/app/.well-known/acp.json/route.ts`, `apps/web/src/app/.well-known/ucp/route.ts`) after gating on published storefronts and `storefront_brand_settings.allow_agent_discovery` opt-out; no unverified capability was promoted and no production rollout status changed. Earlier revision `4b6d41fe80cef0131e27efe4679458b389452496`. Re-reviewed shipping quote matching and shipment booking (`apps/web/src/lib/shipping/book-order-shipment.ts`) after forwarding validated international quote assignments to shipment conversion; no agent permissions or production capability status changed. Earlier revision `4574804c77531db5d7651af13319a079e4e98f04`. Re-reviewed after syncing `main` (`988f032aa7`, mobile receipt preview + Oxygen auth) and keeping unamended VAT-inclusive and missing-exemption-reason invoices unpinned for Peppol compliance, guarding bound pending/processing Paystack checkouts during legacy upgrades, serializing `record_verified_paystack_cancellation_refund_v1` with `baci_order_payment`, and using NULL-safe disabled-search assertions. Earlier revision `ab229d077843f0f1ee32411de2fae71a0bc506da`. Re-reviewed after syncing `main` (`45e7ed06dd`, BVN partial match and retry guards). Earlier revision `5bea6844d80a18710f1837fa7ca7efb28d0bc190`. Re-reviewed after syncing `main` (`4b0758bfb4`, Oxygen eligibility logging). Earlier revision `4c3aae421d7f26030cb0d624d3bde848634bc0e9`. Re-reviewed after syncing `main` (`10b3586d7e`, Pay on Delivery server preload). Earlier revision `ced8cab29df4be1fc5ec931babe931ebd80a3e0a`. Re-reviewed after syncing `main` (`9155996c3d`, PiggyVest storefront invoice opt-in flag; `10b3586d7e`, Pay on Delivery server preload). Earlier revision `6e8c5b22b80fff58e0e442c053af340094a794b8`. Re-reviewed Pay on Delivery dashboard settings (`apps/web/src/app/dashboard/settings/payments/pay-on-delivery/`) after converting to an async Server Component with parallel settings/brands preload, DashboardAuthGuard preservation, and background revalidation; no agent permissions or production capability status changed. Earlier revision `e6caa4907578d5b9a5ee3fca834878423d386d09`. Re-reviewed after syncing `main` (`433d5d7f64`, storefront-edge snapshot refresh) and hardening legacy config upgrade candidate-ID locking, `resolve_paid_order_checkout_capture` config `FOR SHARE` serialization, `confirm_paid_order_amendment` transaction `FOR SHARE` locking and open-order ledger guard scope, unamended VAT-with-shipping Peppol compliance preservation, and independent legacy-preservation rollout tests. Earlier revision `42432c6f40644a22c0fe92bc6a3881234b350ec6`. Re-reviewed after syncing `main` (`60423b5eef`, Pay with Card / Pay with Bank Transfer checkout split) alongside two-statement `FOR UPDATE` locking before legacy activity checks in `upgrade_active_legacy_paid_order_amendment_configs()` and NULL-safe rollout test assertions. Earlier revision `beae6739737df11d0d6797f107eaacb03f978fa1`. Earlier revision `1e08b59572c46dcc39920bfd4528f23be87ba7da`. Re-reviewed preservation of explicit `enabled = false` kill-switch rows during legacy-pilot upgrades, narrowed paid-order transaction guard lock scope, and explicit boolean materialization on confirmation. Earlier revision `0aa6ea089d60a3fc66cfded2054dfff1228cc437`. Re-reviewed default all-merchant enablement for merchant-recorded paid-order item changes (`effective_paid_order_amendment_config`), safe upgrade of idle paused/legacy pilot rows, per-merchant kill-switch preservation, and checkout independence. Earlier revision `d57b2c7dfea4dde7a9cc3c814e1962ff3b5c7f14`. Re-reviewed restored Paystack customer-fee guard in replacement search, ambiguous tax-basis VAT divergence rejection, atomic unamended paid-order document snapshots across channels, and extracted UI/invoice helper modules. Earlier revision `be3dd04acf21e9c9a5f2779060cc812341cfda13`. Re-reviewed fiscalized/static-PDF eligibility exclusion, provider-refund review locking, condition-offer search filtering, zero-VAT standard rate preservation, overlapping tax-header resolution, historical unamended tax subtotals, pinned payment reads, and legacy inclusive receipt tax-basis inference. Earlier revision `f389cdbcd91c3ee08a6bfaf8c4ab1fe3ac9e985d`. Re-reviewed frozen VAT exemption-reason preservation and Peppol validation on pinned merchant-recorded amendment documents after syncing current main. Earlier revision `d8be6a482065cc5103f5db075b950a9d0b9760ec`. Re-reviewed inclusive VAT extraction through quote, confirmation, and revised invoice. Earlier revision `7f001380f2ae8055b60f974596376e7ad4ffa5a9`. Re-reviewed amendment VAT validation and merchant reference entry. Earlier revision `e8640f295c95d5b340a020d477a77b6020a2529a`. Re-reviewed the same paid-order fallback after syncing current main. Earlier revision `558732c8f2e4f481020cda45f54050c5a3008c61`. Re-reviewed safe fallbacks for unamended invoice originals. Earlier revision `fbda86b7bbb1560f0975353e19748b7db63a6297`. Re-reviewed settlement-family configuration and receipt deduplication across bank evidence and merchant-recorded changes. Earlier revision `ad419e35c25ee7dcb833eca00d156a4fdc97b04d`. Re-reviewed immutable financed orders and net taxable bases on merchant-recorded order changes. Earlier revision `139567a039868e87706d01b68010521153a6808d`. Re-reviewed shared document validation and pinned invoice totals for merchant-recorded order changes. Earlier revision `b9f08fcb8e6448589690e8abfb36a306a4efe419`. Re-reviewed the matched item-change refund guard for fee-bearing Paystack payments and paid-order invoice and recovery validation. Earlier revision `55d8d0d59b54dd7af84fe4ffc44b79942b9d9e74`. Re-reviewed merchant-recorded differences on paid-order replacements and the resulting invoice and receipt snapshots. The staged rehearsal used synthetic records. No agent access or production capability status changed. Previously reviewed against `bd61786eaf4d506ed26fc9e6a64ff16bb361b1c9`. Re-reviewed Pay on Delivery dashboard settings (`apps/web/src/app/dashboard/settings/payments/pay-on-delivery/`) after the single-screen UX redesign and removing duplicate brand/allow-all rows from Exceptions & custom rules; no agent permissions or production capability status changed. Previous revision `be5e0ca28cdac1a5ad695fa021ebd3b3d9f7d200`. Re-reviewed the shared invoice and receipt layout and mobile-admin document classification. No agent permissions or production capability status changed. Previous revision `c81ee82685355112db6fe67c6ef5697f3edd5ea4`. Re-reviewed payment configuration and Pay on Delivery dashboard settings (`apps/web/src/app/dashboard/settings/payments/pay-on-delivery/`) after adding merchant-customizable Pay on Delivery location and shipping-zone rules with Store Pickup bypass; no production capability was promoted and no agent-facing access changed. Previously reviewed against `edc96ef34d3f91febe072bef3187bf121c6e7144`: re-reviewed the full-code storefront MCP source and its Linux runner (`apps/web/tools/experience-runner/linux-runner.ts`) after passing the per-kind compiler output budgets through to the host subprocess. The production installation and activation requirements still apply. Previously reviewed against `1fd2947e2f4969931eabae8c4cef7b89832c5158`. After syncing to main at 3b84a7017f975923ceb5cc88b601503fb59eee5c, re-reviewed the paid-order item replacement capability and current payment configuration / Pay on Delivery eligibility evidence. The Change items pilot remains disabled; no production capability was promoted and no real order or payment was touched. Earlier review against `731a9f68c132a8d7cf53589da452c95e40430be5` covered merchant-customizable Pay on Delivery catalog/subtotal rules and grouped checkout eligibility. Previously reviewed against `7180488cc141d7d32ac595ac5d424a3af0fc322a`: Juicyway crypto payment initialization and verification paths were re-reviewed after extracting `resolveJuicywaySessionAmount`, switching conversion to Juicyway buy rates with CoinGecko fallback, and verifying via `/payment-sessions/{id}`; no unverified capability was promoted and no agent-facing access changed. Previously reviewed against `033974fb8cfd84bc908c132e78bb8e8c5cf896f5`: Mobile-admin invoice and order creation paths (`apps/mobile-admin/hooks/createOrderDetailsReceiptActions.ts`, `apps/mobile-admin/hooks/useNewOrderController.ts`) were re-reviewed after adding optional `billing_company_name` ("Company for Customer") billing display and Nigerian bank suggestions; no unverified capability was promoted and no agent-facing access changed. Previously reviewed against `85cf31ff0bf56c2ad6ba90a89c1cfe83761e3554`: invoice previews and PDFs share the merchant template (`apps/web/src/lib/receipt-pdf-generator.ts`, `apps/mobile-admin/hooks/createOrderDetailsReceiptActions.ts`); no unverified capability was promoted and no agent-facing access changed. Previously reviewed against `f103a696decd2f57346679004b5401e790c08eca`: `llms-markdown-platform.ts` and `pricing-data.ts` were re-reviewed after gating Multi-Branch (2nd+ active branch) to Pro+, Ads OAuth & ROAS analytics to Pro+, and enforcing the 10-product Free limit server-side; no unverified capability was promoted and no agent-facing access changed. Previously reviewed against `d3dbf33eb0a7e825e854689fc1136621b40db5a7`: public platform pricing (`apps/web/src/app/(platform)/pricing/page.tsx`) and `llms-markdown-platform.ts` were re-reviewed after upgrading the `usebaci.com` feature catalog, interactive preview, and pricing matrix; no unverified capability was promoted and no agent-facing access changed. Previously reviewed against `50224cd49ec534f83196a88f5bbf95e1c52c938f`: custom-domain BYOD onboarding and the Cloudflare for SaaS multi-tenant lifecycle (restricted writer boundary, verification refresh, scheduled reconciler, inbound-only `verifying_routing` Edge Config sync, zone-grouped multi-tenant outbox purge, and multi-record connect-domain UI) were re-reviewed alongside existing domain claims. The web order detail page was re-reviewed after adding an Ogabassey-only staff card that requests a one-time bank account number for an unpaid order; no agent-facing capability or access changed. Web checkout `payment-step-availability.ts` (allowing vouchers and store credit with all payment methods when net payable > 0) was re-reviewed alongside payment configuration and the merchant Oxygen admin enablement toggle alongside storefront availability and workflow-start gates. Staff-entered mobile orders were re-reviewed after the delivery-address selection change, rapid street edits, pending Places details and save/quote concurrency checks, following the current-main sync. Current-main customer checkout quote rejection, destination/state matching and stale-quote recovery were also reviewed, alongside the paid partner pickup and parcel-binding evidence and prior expense review. The web order detail, cancellation, and invoice paths were reviewed alongside the feature-gated item replacement flow. The paid-order replacement pilot remains disabled.

Previously reviewed 4 December 2026 after integrating current main at source revision
`5bf9df3eb16ed36f8f976d6f1bbd95174b4bfee5`. Re-reviewed the private full-code storefront MCP pilot, its independent-verification credential renewal, focused onboarding, proof, consent and runtime modules, guarded rootless rehearsal, worker startup readiness, retryable busy build yield, renewed capture owner checks, enrolled-owner reconnect with authenticated apex enrollment lookup and signed intent, protected cancellation state, connection-lifetime claim guard, and optional onboarding path for one enrolled synthetic email. The existing synthetic owner path retains its exact store binding. The broker verifies onboarding consent and uses normal user RLS to create the first private store. The database rejects adopting an existing store even if native signup creates it during onboarding. A lost receipt confirmation starts a fresh ChatGPT authorization. The isolated verifier checks its configured enrollment against the exact actor and store. The Worker and origin listener share the browser-context check for private preview GET requests. The listener also requires the relay key and a valid ticket. The Worker forwards only present Fetch Metadata fields, checks the response MIME type, and preserves the credentialless embedder policy on sandbox HTML documents only. Sandboxed private-preview subresource CORS answers the opaque origin only. Active pilot qualification can renew its short build lease within a fixed deadline only when the broker connection outlives that deadline. The runner checks per-job cgroup limits before launching its sandbox and admits one sandbox at a time. A pre-dispatch busy result rotates the exact pilot attempt nonce and returns its job to queued for retry. Hosted Auth token lifetime, deployment, and merchant access require separate verification.

Previously reviewed against `bd61786eaf4d506ed26fc9e6a64ff16bb361b1c9`: re-reviewed Pay on Delivery dashboard settings after the single-screen UX redesign and removal of duplicate brand/allow-all rows from Exceptions & custom rules. No agent permissions or production capability status changed. Previously reviewed against `be5e0ca28cdac1a5ad695fa021ebd3b3d9f7d200`. Re-reviewed the shared invoice and receipt layout and mobile-admin document classification. No agent permissions or production capability status changed. Previous revision `c81ee82685355112db6fe67c6ef5697f3edd5ea4`. Re-reviewed payment configuration and Pay on Delivery dashboard settings (`apps/web/src/app/dashboard/settings/payments/pay-on-delivery/`) after adding merchant-customizable Pay on Delivery location and shipping-zone rules with Store Pickup bypass; no production capability was promoted and no agent-facing access changed. Previously reviewed against `edc96ef34d3f91febe072bef3187bf121c6e7144`: re-reviewed the full-code storefront MCP source and its Linux runner (`apps/web/tools/experience-runner/linux-runner.ts`) after passing the per-kind compiler output budgets through to the host subprocess. The production installation and activation requirements still apply. Previously reviewed against `1fd2947e2f4969931eabae8c4cef7b89832c5158`. After syncing to main at 3b84a7017f975923ceb5cc88b601503fb59eee5c, re-reviewed the paid-order item replacement capability and current payment configuration / Pay on Delivery eligibility evidence. The Change items pilot remains disabled; no production capability was promoted and no real order or payment was touched. Earlier review against `731a9f68c132a8d7cf53589da452c95e40430be5` covered merchant-customizable Pay on Delivery catalog/subtotal rules and grouped checkout eligibility. Previously reviewed against `7180488cc141d7d32ac595ac5d424a3af0fc322a`: Juicyway crypto payment initialization and verification paths were re-reviewed after extracting `resolveJuicywaySessionAmount`, switching conversion to Juicyway buy rates with CoinGecko fallback, and verifying via `/payment-sessions/{id}`; no unverified capability was promoted and no agent-facing access changed. Previously reviewed against `033974fb8cfd84bc908c132e78bb8e8c5cf896f5`: Mobile-admin invoice and order creation paths (`apps/mobile-admin/hooks/createOrderDetailsReceiptActions.ts`, `apps/mobile-admin/hooks/useNewOrderController.ts`) were re-reviewed after adding optional `billing_company_name` ("Company for Customer") billing display and Nigerian bank suggestions; no unverified capability was promoted and no agent-facing access changed. Previously reviewed against `85cf31ff0bf56c2ad6ba90a89c1cfe83761e3554`: invoice previews and PDFs share the merchant template (`apps/web/src/lib/receipt-pdf-generator.ts`, `apps/mobile-admin/hooks/createOrderDetailsReceiptActions.ts`); no unverified capability was promoted and no agent-facing access changed. Previously reviewed against `f103a696decd2f57346679004b5401e790c08eca`: `llms-markdown-platform.ts` and `pricing-data.ts` were re-reviewed after gating Multi-Branch (2nd+ active branch) to Pro+, Ads OAuth & ROAS analytics to Pro+, and enforcing the 10-product Free limit server-side; no unverified capability was promoted and no agent-facing access changed. Previously reviewed against `d3dbf33eb0a7e825e854689fc1136621b40db5a7`: public platform pricing (`apps/web/src/app/(platform)/pricing/page.tsx`) and `llms-markdown-platform.ts` were re-reviewed after upgrading the `usebaci.com` feature catalog, interactive preview, and pricing matrix; no unverified capability was promoted and no agent-facing access changed. Previously reviewed against `50224cd49ec534f83196a88f5bbf95e1c52c938f`: custom-domain BYOD onboarding and the Cloudflare for SaaS multi-tenant lifecycle (restricted writer boundary, verification refresh, scheduled reconciler, inbound-only `verifying_routing` Edge Config sync, zone-grouped multi-tenant outbox purge, and multi-record connect-domain UI) were re-reviewed alongside existing domain claims. The web order detail page was re-reviewed after adding an Ogabassey-only staff card that requests a one-time bank account number for an unpaid order; no agent-facing capability or access changed. Web checkout `payment-step-availability.ts` (allowing vouchers and store credit with all payment methods when net payable > 0) was re-reviewed alongside payment configuration and the merchant Oxygen admin enablement toggle alongside storefront availability and workflow-start gates. Staff-entered mobile orders were re-reviewed after the delivery-address selection change, rapid street edits, pending Places details and save/quote concurrency checks, following the current-main sync. Current-main customer checkout quote rejection, destination/state matching and stale-quote recovery were also reviewed, alongside the paid partner pickup and parcel-binding evidence and prior expense review. The web order detail, cancellation, and invoice paths were reviewed alongside the feature-gated item replacement flow. The paid-order replacement pilot remains disabled.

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
| Jumia integration | [Channels](../../apps/web/src/app/dashboard/channels/page.tsx) for connections and orders; Channels and Products for staging eligible Gaming batches, saved history and recovery | `apps/mobile-admin/app/(admin)/sales-channels.tsx` for connection management |
| Payments | `apps/web/src/app/dashboard/settings/payments/` | Payment configuration screens; verify gateway/country rules |
| Shipping | `apps/web/src/app/dashboard/settings/shipping/` | Order shipment actions; verify provider coverage |
| Orders, invoices, receipts | `apps/web/src/app/dashboard/orders/`, `apps/web/src/lib/invoice-generator.ts` | Order detail and manual-entry flows |
| Staff permissions | `apps/web/src/app/dashboard/staff/` | Staff screens and merchant authorization hooks |
| Catalog/imports | `apps/web/src/components/products/csv-bulk-import-dialog.tsx` | Products and inventory screens |
| Expenses/profit/follow-ups | Refer to reviewed capability source refs | Expenses, analytics and `useFollowUpQueue.ts` |

Always trace UI → validation → identity/permission → business service → RLS
before turning a dashboard action into an agent tool. A button or API filename
does not prove a complete supported workflow.

### Jumia dashboard evidence

The former stock-sync action and its hook are retired. Keep this list in
sync with the Channels page when adding or removing actions.

- Dashboard: [client page](../../apps/web/src/app/dashboard/channels/client-page.tsx) ([tests](../../apps/web/src/app/dashboard/channels/client-page.test.tsx)),
  [connection card](../../apps/web/src/app/dashboard/channels/jumia-connection-card.tsx) ([tests](../../apps/web/src/app/dashboard/channels/jumia-connection-card.test.tsx)) and
  [marketplace identity](../../apps/web/src/app/dashboard/channels/jumia-marketplace-identity.tsx) ([tests](../../apps/web/src/app/dashboard/channels/jumia-marketplace-identity.test.tsx)).
- Connection: [dialog](../../apps/web/src/app/dashboard/channels/connect-jumia-dialog.tsx) ([tests](../../apps/web/src/app/dashboard/channels/connect-jumia-dialog.test.tsx)),
  [manual form](../../apps/web/src/app/dashboard/channels/connect-jumia-manual-form.tsx) ([tests](../../apps/web/src/app/dashboard/channels/connect-jumia-manual-form.test.tsx)) and
  [discovery storage](../../apps/web/src/app/dashboard/channels/jumia-discovery-resume-storage.ts) ([tests](../../apps/web/src/app/dashboard/channels/jumia-discovery-resume-storage.test.ts))
  with [resume coverage](../../apps/web/src/app/dashboard/channels/connect-jumia-dialog-resume.test.tsx).
- Order sync and legacy feed observations: [channel actions](../../apps/web/src/app/dashboard/channels/use-jumia-channel-actions.ts) ([tests](../../apps/web/src/app/dashboard/channels/use-jumia-channel-actions.test.ts)),
  [integration requests](../../apps/web/src/app/dashboard/channels/use-jumia-integrations.ts) ([order sync and integration tests](../../apps/web/src/app/dashboard/channels/use-jumia-integrations.test.ts), [feed-status tests](../../apps/web/src/app/dashboard/channels/use-jumia-integrations.feed-status.test.ts)) and
  [feed-status feedback](../../apps/web/src/app/dashboard/channels/jumia-feed-status-toast.ts) ([tests](../../apps/web/src/app/dashboard/channels/jumia-feed-status-toast.test.ts)).
- Saved submission history and explicit recovery: [history disclosure](../../apps/web/src/components/products/jumia/jumia-history-disclosure.tsx),
  [cached history panel](../../apps/web/src/components/products/jumia/jumia-cached-history-panel.tsx),
  [saved batch list](../../apps/web/src/app/api/marketplace/jumia/products/export-batches/route.ts),
  [saved batch detail](../../apps/web/src/app/api/marketplace/jumia/products/export-batches/[batchId]/batch-detail-handler.ts)
  ([tests](../../apps/web/src/app/api/marketplace/jumia/products/export-batches/[batchId]/batch-detail-handler.test.ts)),
  [cancellation boundary](../../apps/web/src/app/api/marketplace/jumia/products/export-batches/[batchId]/cancel-batch.ts) and
  [retry and refresh handler](../../apps/web/src/app/api/marketplace/jumia/products/export-batches/[batchId]/refresh/refresh-handler.ts)
  ([route tests](../../apps/web/src/app/api/marketplace/jumia/products/export-batches/[batchId]/refresh/route.test.ts)).

## Actual agent surfaces: keep the actors separate

| Surface | Evidence | Current boundary |
| --- | --- | --- |
| Shopping MCP | `apps/web/mcp-server/server.ts`, `apps/web/mcp-server/agentic-ucp-tools.ts` | Ogabassey buyer-facing catalog, cart and checkout tools; `OGABASSEY_SLUG` is fixed. Conditional registration depends on runtime configuration. Guest OAuth candidate (`apps/web/mcp-server/guest-oauth-runtime.ts`, `apps/web/mcp-server/guest-oauth-http.ts`, `apps/web/mcp-server/register-connected-cart-read.ts`) binds cart authority to a guest connection without a shopper account. Connected discovery omits the stateless `prepare_storefront_cart_link`; anonymous discovery exposes it. The misleading link-only `add_to_cart` name is retired, so clients with cached tool lists must refresh discovery. Production defaults off. Owner-approved isolated QA has storage and scoped credentials; real browser consent, authenticated discovery and fresh-session cart mutations pass. Conversational ChatGPT add/remove and website handoff into empty Incognito guest checkout pass. Native-app acceptance remains pending. On 2026-10-23 the owner authorized guest OAuth activation only for the new `/submission/mcp` endpoint after clean review and CI; activation and current production readiness must be verified independently of this source map. The original connection and old app configurations must be preserved. The resource URL override is same-origin HTTPS without credentials, query or fragment; path-specific discovery matches that exact resource. Reserved HTTP routes and ambiguous encoded paths are rejected. Consent admission uses a shared resource-scoped 600-per-five-minute budget with bounded backpressure; a separate tenant-wide 2,000 retained-grant ceiling leaves headroom for existing sessions. Initial connected widget adds read the current quantity first. Encrypted 30-second refresh receipts recover a lost rotation response; later reuse still revokes the family. New consent in `apps/web/mcp-server/guest-oauth.ts` and `apps/web/mcp-server/config/guest-oauth-lifetime.ts` enables a refresh-renewed 90-day idle authorization lease. Legacy grants and pending old consents/codes retain their previous deadline. `apps/web/mcp-server/guest-oauth-cart-lifetime.ts` selects a fresh empty cart by CAS after the separate seven-day cart deadline; expired contents are never copied or extended. These renewal changes are source-tested, not yet released. Transport follows the configured resource path, consent tabs use independent cookies, and expired OAuth workers fail readiness. Widget refresh reports connected cart items missing from its catalog. The private cart text-continuation candidate defaults off; activation requires separate owner-approved configuration and live client privacy/retention qualification. Not a multi-tenant Baci admin connector. |
| Merchant storefront protocols | `apps/web/src/app/.well-known/acp.json/route.ts`, `apps/web/src/app/.well-known/ucp/route.ts`, `apps/web/src/lib/agentic/acp-discovery-profile.ts`, `apps/web/src/lib/agentic/ucp-shopping-profile.ts`, `apps/web/src/lib/agentic/checkout.ts`, `apps/web/src/lib/agentic/checkout-session-tax.ts`, `apps/web/src/lib/agentic/agentic-line-tax.ts`, `apps/web/src/lib/agentic/checkout-totals.ts`, `apps/web/src/lib/agentic/ucp-response-adapters.ts` | Merchant-scoped, published-only ACP/UCP discovery, catalog, carts, checkout and orders; `storefront_brand_settings.allow_agent_discovery` opt-out and enabled capabilities/auth/payment readiness apply. A REST interface is not automatically an MCP tool. |
| Browser tools | `apps/web/src/components/storefront/webmcp-storefront-tools-builder.ts` | Browser-bound storefront tools. Inspect current registrations and browser session authority. |
| Merchant connector gateway | `apps/web/src/lib/connector/manifest.ts`, `apps/web/tools/connector-gateway/` | R0 manifest names (version `r0.4`, data-only, no routes) for four read-only tools planned for the R1 pilot: `orders.list`, `orders.get`, `inventory.levels`, `analytics.summary`. The gateway implementation — scoped owner grants, branch selection, tool-time permission checks and revocation — lives in `apps/web/tools/connector-gateway/`, but the R1 pilot runtime is unverified; do not treat these tools as pilot-callable. REST/OpenAPI, not a ChatGPT MCP server. |
| Store-builder ChatGPT integration | Private full-code MCP pilot for the configured synthetic owner and store, plus one enrolled synthetic email by default. An explicit self-service option permits separate private stores for newly verified owners | Onboarding uses one branded approval and email verification before it grants access to the first private store. Enrolled-owner reconnect requires a signed intent and authenticated apex enrollment lookup. Invalid cancellation state leaves the pending transaction available. The public pilot listeners wait for the private runner and verifier handlers to become ready. The pilot tools allow store discovery, private code editing and upload, isolated builds, and signed-in previews with simulated shopping. Store creation happens during onboarding. The tool allowlist excludes applying drafts, publication, rollback, orders, payments and Baci AI. Deployed ChatGPT access requires separate verification. [Pilot service](../../apps/web/tools/builder-pilot/service.ts) · [Builder tool allowlist](../../apps/web/builder-mcp-server/pilot-builder-tools.ts) · [Experience tool allowlist](../../apps/web/builder-mcp-server/pilot-experience-tools.ts) · [Qualification package](../connectors/experience-runner-delivery-qualification.md) |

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
