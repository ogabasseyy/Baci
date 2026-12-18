# PiggyVest one-time accounts on Ogabassey invoices

Owner decision (2026-11-28): Ogabassey order invoices may carry a PiggyVest
one-time (disposable) bank account instead of the Paystack DVA, and a paid
transfer must confirm the order automatically. Every other merchant keeps
Paystack, unchanged.

## Facts proven live (2026-11-28, Ogabassey Expense Profile wallet)

- `POST /api/v1/wallet/reserve-account` (`type: disposable`) answers **HTTP 202**
  "Initiated account reservation" with no account number. The number arrives
  about 10 s later in webhook `reserve_virtual_account.success`
  (`eventData.account_number`, `account_name`, `bank_name` "POCKET",
  `account_type` "Disposable", `provider_reference`, `identifier` = wallet id
  we sent, `wallet_id` = PiggyVest's internal wallet id).
- An exact payment arrives about 12 s later as `bank-transfer.inflow.success`
  with `eventData.recipient_bank_account_number`, `amount` (kobo), `fee` 0,
  `status` COMPLETED.
- With `EXACT_ONLY`, a wrong amount is refused at the sender's bank and a
  second payment after the first is reversed. **Single use.** Neither produced
  a webhook.
- Account name = `<registered company>/<name we send>`.
- Calls must leave from the allowlisted IPv4 egress (the relay already does).

## Money-safety rule (blocking)

Today an inflow to a disposable account would reach the wallet inflow
handlers, which key on `customer_id` + `pvb_wallet` and never on
`recipient_bank_account_number`. It would either 503-loop as unmapped or be
credited to a mapped wallet. The order-account branch MUST run first and
claim any inflow whose `recipient_bank_account_number` matches a PiggyVest
order account, before the bank inbox, primary inflow and legacy ledger stages.

## Design

1. **Request table** `piggyvest_order_account_requests` (RLS on, no client
   policies, service-role/definer writers only): order_id, merchant_id
   (Ogabassey only), our `reference` (unique), wallet_id, expected amount
   (kobo), expiry, status (`requested | active | failed | superseded`),
   account fields once attached, provider_reference.
2. **Reserve**: an Ogabassey-only server helper calls the existing PiggyVest
   client (through the egress relay) with `EXACT_ONLY`, the order's outstanding
   amount, and `name` = the store's display label. It records the request
   before calling. A 202 leaves the row `requested`.
3. **Attach** (`reserve_virtual_account.success`): match on our reference
   (`pvb_reference`, which the event schema must keep) and wallet identifier.
   Insert or replace the `order_payment_accounts` row with `provider =
   'piggyvest'`, `expires_at`, `assigned_at`, `payable_amount`.
4. **Confirm** (`bank-transfer.inflow.success`): when the recipient account
   number matches an active PiggyVest order account, check the exact amount
   and that the order is still unpaid, create the payment transaction
   idempotently on the PiggyVest reference, and finalize the order through the
   same path Paystack uses. Money already sits in the merchant's own PiggyVest
   wallet, so the settlement is booked as **direct-to-merchant** (the PayPal
   BYOK precedent, `record_merchant_settlement_v2`), never as a Baci-held
   balance.
5. **Invoice selection**: an active PiggyVest row outranks Paystack in the
   shared selector (TS and SQL mirror). An expired or used one never shows.
6. **Customer privacy**: the provider name never reaches customer-facing
   payloads or text.

## Stages (separate commits, one draft PR)

1. Migration + event schema + webhook guard/attach/confirm, with tests.
2. Reserve helper + Ogabassey-only staff route ("Get PiggyVest account number").
3. Selector precedence + invoice rendering + "get a new number" on expiry.
