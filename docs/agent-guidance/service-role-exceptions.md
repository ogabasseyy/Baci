# Service-role exception renewals

## Historical contracts

The legacy exceptions recorded in `.ruler/01-critical-rules.md` expired on
2026-09-16. Their historical text is preserved; this document does not renew
those contracts collectively or establish that their runtime edges were retired.

## Platform analytics only

<!-- exception: platform-analytics-bridge status=approved expires=2026-09-30T00:00:00.000Z -->

The repository owner explicitly approved this narrow renewal on 2026-09-27
in the Codex conversation for PR #3523, after being asked to approve only the
platform-events forwarding edge until September 30 or verified worker cutover,
whichever comes first.

The renewal expires at **2026-09-30T00:00:00.000Z**, or verified replacement of
this edge by restricted-worker delivery, whichever occurs first. It authorizes
only this existing server-side call graph:

`apps/web/src/app/api/platform/events/route.ts` →
`apps/web/src/app/api/platform/events/platform-event-forwarding.ts` →
`apps/web/src/lib/supabase/admin.ts#createAdminClient('event-pipeline')`.

The sole privileged database operation is reading `platform_settings` with the
existing exact projection:
`google_analytics_id, ga4_api_secret, facebook_pixel_id, facebook_capi_token`.
Its purpose is preserving existing platform GA4/Facebook event delivery during
the restricted-worker migration. Existing validation, event identity and provider
retry behavior must remain intact.

The backend credential bypasses RLS; these restrictions constrain approved use,
not the key's inherent capability. Credentials must never enter responses, logs,
event payloads or client bundles. No merchant analytics edge, sibling importer,
additional projection, write, RPC or generic service-role operation inherits this
approval. In particular, the `/api/events` and `/api/analytics/conversion` legacy
exceptions remain expired.

This approval does not authorize merging, deployment, production feature-flag
changes or worker activation. A receipt refresh does not renew this exception.
At expiry, remove the privileged edge or obtain a new explicit owner decision;
do not silently extend the date. The durable worker replacement still requires
the validation and rollout gates in [the pipeline runbook](../ops/durable-event-pipeline.md).

## Retirement status

PR #3568 removes the platform route's direct privileged forwarding edge after
its recorded expiry (pending merge and validation). The route continues to persist accepted events through
its existing ingress path. The restricted worker adapter remains available,
but this change does not activate delivery or establish production cutover.

## Merchant cancellation refund push only

<!-- exception: paystack-cancellation-refund-merchant-push status=approved expires=2026-10-28T00:00:00.000Z -->

The repository owner approved a 30-day exception in the Codex conversation for
PR #3522 on 2026-09-28. It expires at **2026-10-28T00:00:00.000Z**. It covers
only the authenticated `cancellationsOnly=true` branch of
`apps/web/src/app/api/cron/process-settlements/route.ts`, its
`process-cancellation-drain.ts` worker, and the
`processed_merchant_push` / `failed_merchant_push` delivery in
`drain-paystack-refund-notifications.ts` through
`apps/web/src/lib/expo-push.ts#notifyMerchant`.

The privileged client in that existing push helper may read active admin-app
`push_tokens` for the queue row's merchant, record the associated
`push_notification_tickets` and `push_notification_attempts`, and deactivate
provider-rejected tokens under its existing error rules. The worker must derive
merchant and order identity from its claimed database row, preserve the cron
secret check, and use the payment notification channel. It must not accept a
merchant ID from a request body or expose tokens or credentials in a response.
No sibling notification, storefront push, generic admin-client query, or
other cron path inherits this exception.

This approval does not authorize merging, deployment, or a broader renewal.
At expiry, replace the privileged delivery edge or obtain a new explicit owner
decision with exact scope and expiry recorded here.

## Shipping quote booking economics only

<!-- exception: shipping-quote-booking-economics status=approved expires=2026-10-24T00:00:00.000Z -->

The owner's explicit approval of this exact renewal in the Codex release
conversation for PR #3710 on 2026-10-17 authorizes only the existing server-side
booking-economics read boundary. This renewal takes effect only after that
explicit approval; general merge or deployment authorization does not renew it.
It expires at **2026-10-24T00:00:00.000Z**, or verified replacement by a restricted
worker capability, whichever occurs first. The historical exception is unchanged.

The permitted chain is `shipping-quote-booking-economics.ts#getShippingQuoteBookingEconomics`
through `server-shipping-quote-booking-economics-client.ts` to the branded
`createServiceClient('shipping-quote-booking-economics')`. It is restricted to the
four existing callers:

- `apps/web/src/lib/shipping/book-order-shipment.ts`
- `apps/web/src/lib/shipping/run-claimed-order-wallet-or-checkout-booking.ts`
- `apps/web/src/lib/shipping/refresh-wallet-order-shipment-quote.ts`
- `apps/web/src/app/api/shipping/book/load-direct-booking-context.ts`

Normal request authentication, trusted merchant resolution and the existing
owner/staff permissions must complete before constructing the privileged client.
Merchant identity must come from that authorization; request-body tenant IDs do
not grant authority. Preserve the existing order/merchant/selected-quote or
attestation checks in the database projection.

The sole privileged operation is `public.get_shipping_quote_booking_economics`
with the existing merchant/order/quote arguments. Its exact read projection is
`provider_cost, platform_margin, platform_margin_bps, pricing_version,
shipping_provider_cost, shipping_platform_margin, shipping_pricing_version,
shipping_platform_retained_amount`. No table query, write, new RPC, new caller or
sibling call graph inherits this approval.

The backend key inherently bypasses RLS; these constraints govern approved use,
not the key's capability. Internal tariff/margin values, credentials and provider
bodies must not enter client bundles, responses, logs or event payloads. This
renewal permits no credential, firewall, authentication-setting or database-grant
change, and renews no other exception. Required review, CI, coordinated deployment,
rollback and recovery-activation checks remain enforced. At expiry, replace this
boundary or obtain a new explicit owner decision; never silently extend it.

## In-app feedback email only

<!-- exception: in-app-feedback-email status=approved expires=2027-01-30T00:00:00.000Z -->

The owner explicitly approved this exception on 2026-10-30 in the Claude Code
conversation that produced PR #3852, after being shown that the shared Zeptomail
sender records delivery attempts with the admin client and offered a
queue-based alternative. It expires at **2027-01-30T00:00:00.000Z**, or when
platform email delivery auditing moves to a restricted worker role, whichever
occurs first.

The permitted chain is `apps/web/src/app/api/feedback/route.ts` →
`apps/web/src/lib/feedback/send-feedback-report-email.ts#sendFeedbackReportEmail`
→ `apps/web/src/lib/zeptomail.ts#sendEmail`, whose only privileged operation is
its existing email delivery-attempt audit. The exact import paths are pinned in
`apps/web/src/lib/events/event-pipeline-feedback-credential-paths.ts` and
`eventPipelineAdminImporters`.

Authentication, CSRF validation, Zod validation, merchant resolution through
`getMerchantForApiRequest`, the per-user rate limit and the RLS-scoped insert of
the report must all succeed before the sender runs. The report is stored only
with the caller's own session. The recipient is the fixed `FEEDBACK_INBOX_EMAIL`
constant; request input never selects a recipient or sender. The request may
name the store the app is showing (`merchantId`; owner-approved on 2026-11-19 in
the same PR #3852 conversation, after Codex flagged the original wording). That
value confers no authority: `getMerchantForApiRequest` must confirm the caller
owns or is staff of that store, and an inaccessible store is refused before any
insert or send. Each send
is a single bounded attempt so a slow provider cannot time out the client after
the report is saved.

No sibling route, caller, table query, write or RPC inherits this approval.
Credentials and provider bodies must not enter client bundles, responses, logs
or event payloads. At expiry, replace this boundary or obtain a new explicit
owner decision; never silently extend it.

## PiggyVest invoice payment confirmation only

<!-- exception: piggyvest-invoice-order-confirm status=approved expires=2027-05-31T00:00:00.000Z -->

The owner explicitly approved this exception on 2026-11-28 in the Claude Code
conversation that built PiggyVest one-time accounts for Ogabassey invoices
(branch `feat/piggyvest-invoice-disposable-accounts`). They were shown that the
PiggyVest webhook holds only the restricted intake login, that marking an order
paid needs the service role, and offered a restricted database path costing
about a day more; they chose "Approve narrow exception". It expires at
**2027-05-31T00:00:00.000Z**, or when order finalization moves to a restricted
worker role, whichever occurs first.

The permitted chain is the CRON_SECRET-gated
`apps/web/src/app/api/cron/piggyvest-invoice-confirm/route.ts` →
`apps/web/src/lib/piggyvest/order-account-confirm.ts#confirmReceivedPiggyvestOrderPayments`
→ the existing `create_payment_transaction` RPC and
`apps/web/src/lib/payments/finalize-order-gateway-payment.ts` (the same
finalizer Paystack uses). It may only read and update
`piggyvest_order_account_requests` rows the webhook already claimed as
`received` for `OGABASSEY_MERCHANT_ID`, create the matching `piggyvest`
transaction keyed on the PiggyVest reference, finalize that order, and book a
direct-to-merchant settlement. The exact import paths are pinned in the
event-pipeline credential path lists.

The webhook itself stays on the restricted intake login: it verifies the
signature, claims the inflow and checks the exact amount in SQL before any row
reaches this cron. No sibling route, merchant, table query, write or RPC
inherits this approval. Credentials and provider bodies must not enter client
bundles, responses, logs or event payloads. At expiry, replace this boundary or
obtain a new explicit owner decision; never silently extend it.

## GIGL tracking notification worker (retired)

The temporary exception for `apps/web/src/app/api/cron/gigl-tracking-notifications/route.ts`
(approved 2026-08-01, reapproved 2026-10-01, due to expire 2026-11-15) has been
removed from `AGENTS.md` and `.ruler/01-critical-rules.md`. Its removal condition
was met: the notification graph no longer constructs any service-role client.

The route now uses the existing restricted `gigl_tracking_worker` capability
(`GIGL_TRACKING_WORKER_TOKEN`, the same JWT the tracking fallback and webhook
expedite already use, so no new secret). Migration
`20261104100000_gigl_notification_worker_wrappers.sql` adds twelve lease-bound
`gigl_worker_*` wrappers and extends the PostgREST request-scope hook allowlist.
Every wrapper is keyed on an outbox row the caller currently leases; tenant,
order, customer, audience and app type are derived inside the database, and the
role keeps no table privilege. Push delivery runs through an injected store
(`apps/web/src/lib/push-store.ts`) so the shared push core imports no
service-role client. DB replay test `supabase/tests/gigl_notification_worker_wrappers.sql`
asserts the grants through the catalog.
