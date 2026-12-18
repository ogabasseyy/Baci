# Storefront checkout funnel

The checkout funnel is split at the point where customer intent changes. An
invoice request is a successful document-generation outcome, not a completed
payment. A card, bank-transfer, crypto, or installment order is only a payment
conversion after the provider or server confirms it.

## Event contract

The canonical events are defined in
`packages/shared/src/contracts/checkout-funnel-analytics.ts` and are emitted by
both the web storefront and mobile storefront.

| Event | Meaning | Required distinguishing properties |
| --- | --- | --- |
| `checkout_progress` | A shopper action, a visible checkout milestone or a quote result | `checkout_step`, optional categorical `reason` or numeric `shipping` |
| `checkout_started` | The customer enters checkout with items | `item_count`, `value`, `currency` |
| `checkout_step_completed` | A validated checkout step is completed | `checkout_step` |
| `checkout_payment_method_selected` | A payment instrument or intent is selected | `payment_method`, `payment_intent` |
| `order_created` | The server creates the order | `order_id`, `payment_status`, `payment_method`, `payment_intent`, `value` |
| `invoice_generated` | The proforma invoice path completes | `order_id`, `payment_intent=proforma_invoice`, `payment_status=unpaid` |
| `payment_started` | A provider or bank-transfer flow is opened | `order_id`, `payment_method`, `value` when available |
| `payment_completed` | A provider/server confirmation is received | `order_id`, `payment_status=paid`, `payment_method` |
| `payment_failed` | A payment attempt fails after an order exists, or a checkout payment error is reported | `payment_method`, `reason` |

Every event carries `checkout_flow=storefront`, `event_version=1`, `source`, and
`channel`. The platform adapter adds `app_surface` (`web` or
`mobile-storefront`), release version, and the normal PostHog identity context.
Customer email, phone, address, payment credentials, and provider payloads are
not funnel properties.

## Finding where shoppers stop

Compare unique people over a 24-hour ordered funnel, separately for web
(`$host=ogabassey.com`) and the shopping app (`merchant_slug=ogabassey`,
`app_surface=mobile-storefront`). Apply those filters to storefront steps.
For server confirmations use `merchant_id`, `app_surface` and the order ID.
Use releases with the new instrumentation and allow the final cohort 24 hours
to finish. Historical mobile starts can include prefetched screens.

Use `checkout_progress` with the indicated `checkout_step` value for each
short name below. Keep optional paths in separate funnels.

| Question | Ordered steps |
| --- | --- |
| Did shoppers enter checkout? | checkout_pressed → `checkout_started` |
| Did the popup interrupt checkout? | identity_opened → guest_selected → `checkout_started`. Separately count identity_dismissed and later returns. Signed-in customers can bypass the popup. |
| Where did sign-in stop? | identity_opened → code_requested → code_sent → code_verification_started → sign_in_succeeded. For google_started and apple_started use `checkout_started` as the return step since web OAuth navigates away. Check sign_in_failed by reason and mobile sign_in_cancelled. |
| Did contact or delivery stop progress? | `checkout_started` → contact_ready → `checkout_step_completed` filtered to `shipping_info`. Inspect contact_invalid separately. Saved details can satisfy contact without typing. |
| Did shoppers find an address? | address_input_started → place_selected. Compare saved_address_selected and manual entry separately. A place selection is optional. |
| Did shipping prices appear? | quote_requested → quote_received → fee_shown. Check quote_empty and quote_failed by reason. Requests can be superseded or run in the background. Fee shown measures a rendered road quote (also app air quotes), selected or first listed, in major currency units. Pickup and manually entered addresses can follow other paths. |
| Did a payment choice lead to an order? | `checkout_payment_method_selected` → order_submit_pressed → `order_created`. Check order_submit_blocked for validation failures. App selection now fires on choice. Continuing to review still emits `checkout_step_completed` with `payment_method`. |

A dismissal or a failed attempt can precede a successful retry. Count a
drop-off only when the next step is absent by the end of the conversion window.
The person funnel can span retries. For order-level reconciliation, join and
deduplicate on `order_id`. A verified server event has `capture_source=server`
and `verified_payment_status` of `paid` or `bnpl_approved`. Use that field to
distinguish actual paid status from financing approval. The original
`payment_status=paid` is retained for existing reports. Oxygen uses
`payment_intent=installments`. Opening an application is a payment start.
Inspect [Oxygen stages](../partners/oxygen/CHECKOUT-FUNNEL.md) independently
of payment confirmation.

## Recommended PostHog funnels

Create separate sequential funnels so mutually exclusive outcomes are not
forced through one misleading final step:

1. **Order creation:** `checkout_started` → `checkout_payment_method_selected` → `order_created`.
2. **Proforma invoice:** the same first three steps, filtered to
   `payment_intent=proforma_invoice`, then `invoice_generated`.
3. **Paid checkout:** the same first three steps, filtered to
   `payment_intent=pay_now` or `installments`, then `payment_started` →
   `payment_completed`.

Break down each funnel by `app_surface`, `channel`, `$os`, and release version.
Use the payment-method step for intent analysis, and the order-created step for
unique order conversion; payment-method selection can repeat and should not be
treated as an order count. Review absolute and relative drop-off, conversion
time, and incomplete recent periods separately. For payment completion, use the
first occurrence matching the order/payment filter and deduplicate by
`order_id`.

This follows the structure recommended by the primary product analytics
guidance: start with the first meaningful event, keep only required sequential
steps, use properties for breakdowns and attribution, and treat the final
success event as the actual outcome. See [PostHog funnels](https://posthog.com/docs/product-analytics/funnels),
[PostHog event naming and ordering](https://posthog.com/docs/product-analytics/best-practices),
and [PostHog schema management](https://posthog.com/docs/product-analytics/schema-management).
For ecommerce terminology, the paid path also follows the standard
`begin_checkout` → payment information → purchase shape described in [Google
Analytics ecommerce events](https://developers.google.com/analytics/devguides/collection/ga4/ecommerce).

## Interpretation notes

- `order_created` measures checkout intent that reached the server. It does not
  prove that money settled.
- `invoice_generated` is the intended success metric for the proforma path.
  “Payment completed” must not be added to that branch merely because the
  invoice page loaded.
- `payment_completed` is emitted only from verified provider completion or a
  server-confirmed paid / `bnpl_approved` order (both on verified server
  settlement transitions and on confirmed web/mobile success surfaces).
  Web and mobile checkout order creation persists the shopper's active non-PII
  `ad_tracking.posthog_distinct_id`, and server emissions resolve `distinctId`
  from `ad_tracking.posthog_distinct_id` -> authenticated `auth.users.id` ->
  `order:<order_id>` fallback (never `customers.id`) so server completions
  stitch directly into the originating `checkout_started -> payment_started`
  funnel. Server emissions also supply deterministic `uuid`, persisted
  order/payment `timestamp`, and `$insert_id` (`payment_completed:<order_id>`)
  so webhook replays and concurrent confirmation races deduplicate in PostHog
  ingestion; reloads of the web confirmation page are session-deduplicated by
  order, and cross-surface funnels deduplicate by `order_id`.
- Pre-boot queued `sendInstantly` events (`payment_completed`) short-circuit the
  web deferred PostHog boot delay and flush on `pagehide` / `visibilitychange`
  via boot-free `sendBeacon` capture if the shopper closes the tab before
  `posthog-js` initializes.
- Existing title-case ecommerce events remain for historical reports. New
  funnels should use the lowercase, versioned contract above; do not mix the
  legacy and canonical events in one conversion definition.
