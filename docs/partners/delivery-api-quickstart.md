# Baci partner delivery API

The Ogabassey catalog and delivery quotes are available to authorized CrossRem clients. Ship on Credit, automatic sync and live fulfillment require separate approval. Wait for Baci to confirm the order and settlement flow before collecting buyer payments. See the [OpenAPI contract](delivery-api.openapi.yaml) for schemas and status codes.

## Before making requests

Use the API base URL Baci gives your team. For the Ogabassey connection, the base URL is `https://ogabassey.com/api/partners/v1`. Call from your backend over HTTPS with `Authorization: Bearer <credential>`. Keep credentials out of browser and mobile clients. Baci configures the catalog, quote, and order permissions for your merchant connection. Amounts are integer minor units of the stated currency. NGN uses kobo.

## 1. Refresh the catalog

Call `GET /catalog` with your read-only credential. Keep each product's `listing_id` as the source key across imports. Use `price_minor` as the listed selling price. For Ogabassey–CrossRem, that price excludes delivery and optional device protection.

Store the last complete catalog and its `ETag`. On subsequent requests send `If-None-Match` with that value. A `200` contains the entire new catalog. Validate it before replacing the old one. A `304` means your existing copy is current. Keep your last good copy on errors, including `503`. The catalog uses `Cache-Control: private, no-cache` and `Vary: Authorization` so each authorized client can keep its catalog body and revalidate it. The order and tracking endpoints send `no-store`.
Catalog reads allow up to 120 requests per connection per minute, including conditional requests. If you receive `429`, wait for the interval in `Retry-After` before polling again.

## CrossRem Ship on Credit

This option requires separate enablement by Baci. After capturing the buyer's payment through Square, submit to `POST /orders` with the active `quote_id`, CrossRem's `partner_order_id`, the delivery `recipient`, `settlement_method: "ship_on_credit"`, and `square_payment_reference`. Use 1–128 letters, digits, periods, underscores, colons, slashes, or hyphens for the order reference printed on the invoice. For a retry after a timeout or an unknown outcome, reuse the same payload and idempotency key. Submit a new handoff before the quote expires.

An accepted handoff reserves its Square payment reference for that merchant connection. Baci trims whitespace around the reference and preserves its case. An exact retry is compared after validation and normalization, so adding or removing only surrounding whitespace on the Square reference leaves the retry unchanged. An exact retry returns the original Baci order ID. Changing an accepted handoff, including its quote ID, while reusing that reference returns `409 ORDER_CONFLICT`. Look up the original submission using `GET /order-submissions?partner_order_id=...`. If the API returns `403 INVALID_CREDIT_HANDOFF_PROOF`, give Baci the response's `request_id` so we can check the handoff.

A `409 ORDER_REVIEW_REQUIRED` or `409 QUOTE_EXPIRED` rolls back the submission, including its claim on the Square reference. Check the recipient details, delivery address, items, and quoted totals. Correct missing contact details in the request. Obtain a fresh quote if the address or order terms changed or the quote expired. Confirm any changed totals before retrying with a fresh idempotency key and the original CrossRem order and Square payment references. No new buyer charge is required for this retry. If you cannot identify the correction or the error persists, give Baci the `request_id` and CrossRem order reference.

An accepted response returns the Baci order ID and creates one unpaid naira invoice. `invoice_payment` shows the total, amount paid, and outstanding balance.

If the accepted response omits `invoice_payment`, read `GET /orders/{orderId}` to retrieve the invoice before paying. Keep the original order ID.

For Ogabassey, `invoice_payment.provider` is `piggyvest`. Request an exact-amount bank account with `POST /orders/{orderId}/installments`, an `Idempotency-Key`, and a JSON body containing `amount_minor` in kobo. Repeat the same request with the same key and amount while the account is pending. Use the bank details and expiry returned when the status is `active`. If the provider omits a name, `Account` or `Bank transfer` is a display label. Confirm the bank and beneficiary before transferring. Pay only that installment amount. The account is single use. Before paying the remaining balance, request a fresh account with a new key for the same Baci order ID and current balance. Only one installment can be outstanding at a time.

For merchants using Paystack, `invoice_payment.account` shows their existing transfer account when available. If it is null and the balance remains open, check the order again or replay the exact order request to retry provisioning. Allow up to 75 seconds before retrying an interrupted provisioning attempt.

Pay the deposit agreed with the merchant. Baci applies verified installments to the same invoice and reports `partially_paid` until the balance clears. Once any positive verified payment is recorded, the merchant can review the amount paid and decide whether it meets their terms before choosing to ship. Use `GET /orders/{orderId}` to follow payment and delivery. When `balance_due_on_delivery` is true, pay the remaining balance to the active account. Baci reports `paid` once the invoice is settled. The Square reference identifies CrossRem's buyer capture. The prepaid format below uses a separate settlement flow.

## 2. Quote delivery before collecting payment

Call `POST /quotes` with the quote credential and a JSON body. The following example uses a fictional listing ID. Use the ID from your catalog import.

```json
{
  "items": [
    { "listing_id": "listing-one", "quantity": 2 }
  ],
  "destination": {
    "address_line1": "10 Example Street",
    "city": "Ikeja",
    "state": "Lagos",
    "country_code": "NG"
  }
}
```

A `201` returns `quote_id`, `currency`, the selected service and delivery estimate, line prices, `subtotal_minor`, `tax_minor`, `delivery_minor`, `total_minor`, and `expires_at`. The pilot offers domestic door delivery and sets expiry to the earlier of ten minutes after quoting or the validity limit returned by the shipping adapter. Show `total_minor` before payment. It includes the item subtotal, Baci VAT on the underlying merchant merchandise where applicable, and delivery. Get a new quote before charging if the order or address changes, or if the quote expires. Baci checks requested quantities before issuing the quote. A quote does not reserve stock.

An unsuccessful quote response means Baci has issued no payable quote. For `QUOTE_ORIGIN_UNAVAILABLE`, keep checkout on hold and share the request ID with Baci support so the merchant can correct its pickup address or contact phone. A missing settlement policy returns `QUOTE_SETTLEMENT_UNAVAILABLE`. Wait for Baci to confirm the configuration before retrying. Retry after a temporary outage such as `CARRIER_UNAVAILABLE` and share the request ID if the error persists.

Keep one active quote per purchase and reuse its ID while it remains valid. A quote request can be retried after a timeout **before** charging the buyer. A quote retry can issue a new quote ID and never charges or reserves stock. Once charging starts, keep the quote ID tied to that payment attempt. If the payment outcome is unclear, check the original attempt before requesting a replacement quote or charge.

## 3. Submit the purchase

Use the [Ship on Credit handoff](#crossrem-ship-on-credit) for approved CrossRem credit orders. The example below is for the prepaid flow only.

After payment captures, call `POST /orders` using the order credential and an `Idempotency-Key` that matches `^[A-Za-z0-9_.:-]{16,128}$`. A UUID works. Keep that key and the original body for retries. Send the original quote ID and the same partner order reference each time. The paid quote fixes the delivery destination for fulfillment. If the destination changes, reconcile the original payment with Baci before starting a new purchase. Include the recipient’s name, phone number, and email.

```json
{
  "quote_id": "20000000-0000-4000-8000-000000000001",
  "partner_order_id": "example-order-reference",
  "recipient": {
    "name": "Example Recipient",
    "phone": "+2348000000000",
    "email": "recipient@example.invalid"
  },
  "payment": {
    "source": "example-provider",
    "reference": "example-capture-reference",
    "amount_minor": 171200,
    "currency": "NGN"
  }
}
```

Submit the verified buyer amount in NGN using your configured provider source. If the claimed amount differs from the quote total, Baci returns `409 ORDER_AMOUNT_MISMATCH` without recording a submission. Check the original provider capture. If the reported amount was a typo, correct it and retry using the same quote, order reference and key. If the buyer paid a different amount, reconcile that payment before starting a replacement purchase. Baci verifies the capture and settlement through the agreed evidence source. A `202` means Baci has recorded the submission. If payment captured before expiry, submit its original reference and quote even after expiry. Baci checks the verified capture timestamp against the quote window. If the capture itself occurred at or after expiry, Baci rejects that evidence and the submission remains pending verification. Reconcile the original payment with the agreed refund owner before attempting a replacement purchase. An accepted replay returns `200` with the original `order_id`. An incompatible reuse of an order reference, quote, or idempotency key returns `409 ORDER_CONFLICT`. After a timeout, check submission status or retry the original request. Do not collect payment again to recover a timed-out submission.

Unsubmitted quotes remain available for late paid-order intake for seven days after expiry. Submit promptly after payment. If an older paid order returns `404 QUOTE_NOT_FOUND`, reconcile the original payment with the agreed refund owner before collecting a replacement payment.

Submissions that still lack a verified capture are removed after both the quote and the submission are at least seven days old. Baci retains verified capture and settlement records for reconciliation.

## 4. Read status and tracking

For a prepaid receipt, call `GET /order-submissions?partner_order_id=example-order-reference`. A receipt reports `pending_verification`, `payment_verified`, `settlement_verified`, `review_required`, or `accepted`. The `accepted` receipt includes `order_id`. The merchant moves the order to processing when it is ready for dispatch. A `review_required` receipt includes a `review_reason`. Retain the original payment and order references. A settlement review can clear when Baci verifies a corrected payout allocation. An order review means the original purchase needs a disposition before a replacement purchase can be attempted.

Send exactly one `partner_order_id` parameter. Baci rejects duplicate references and additional query parameters.

Call `GET /orders/{orderId}` with that ID. Baci returns the payment status, shipping status, and tracking provider and waybill once available. Tracking is `null` until a waybill is recorded. Only the same merchant–partner connection can read an order.
If either status is `unknown`, keep polling and wait for a recognized value before changing the order's state in your system.

For the CrossRem pilot, Baci uses the merchant wallet to book the GIG service originally quoted. If the current service or delivery amount differs, reconcile the difference before booking.

For temporary failures, keep the last known status and retry with backoff. For `500 ORDER_RESPONSE_INVALID`, retain the response's `request_id` for support and check the original order reference before resubmitting. Keep recipient and payment data out of logs. A delivery exception should be reconciled against the shipment before a refund or repeat booking is initiated.
