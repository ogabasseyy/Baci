# Share & Earn sandbox payout · 17 December 2026

**PiggyVest accepted a ₦6,500 sandbox transfer for processing at 12:24 UTC. Settlement is unconfirmed.** The earlier bank submissions were declined. All funding and transfer calls used staging. See the dashboard settings caveat below.

## Test boundaries

The customer request used the real share_account function on an isolated PostgreSQL fixture. The customer enrollment and owner review used the application route handlers with synthetic authenticated identities, local database connections and seeded Paystack verification. The test used the public Paystack bank directory. It did not run a new BVN verification, a deployed session or an interactive device session. PiggyVest wallet retrieval, test funding, bank listing, beneficiary lookup, submission, transaction history and reference checks used the staging provider. An initial local guard stopped a dry attempt before the network call. A fresh disposable fixture ran the single submitted request.

## First attempt

- Two eligible orders contributed ₦5,500 after a partial refund and ₦1,000. The request totaled ₦6,500. The customer had no deposit. A duplicate request was blocked. A customer session could not access the owner queue.
- The test business wallet had no customer owner. A ₦3,000 test credit raised its balance from ₦4,000 to ₦7,000. Its funding record showed zero charge and zero provider charge.
- Paystack lists bank 058 as Guaranty Trust Bank. PiggyVest lists GT Bank. Both sandbox enquiries returned the same beneficiary and account. The implementation now requires an unambiguous listing for this specific alias.
- The owner reviewed and approved the two-order batch. PiggyVest refused the bank POST with HTTP 400 because Expense Profile (Main), the separate transfer-fee wallet, lacked funds. The source still held ₦7,000. The original reference had no matching transaction in wallet history and both scoped and unscoped queries returned 404. No second transfer was submitted.
- The tested build retained the processing lock, with ₦6,500 requested and ₦0 paid. A subsequent local fix records explicit HTTP 400 decline envelopes as failed and keeps them locked. A timeout or 404 alone remains inconclusive. The revised decline path was unit tested only.
- No outbound tariff was returned. The funding charge cannot establish a bank-transfer price. The [fee settings](https://piggyvest.business/docs/api/wallet/transaction-fee) describe payer selection.

## Outstanding after the first attempt

The sandbox API wallet listing did not include Expense Profile (Main). Obtain a confirmed sandbox-only fee wallet ID or test credits from PiggyVest. Reconcile the rejected attempt before another test. Confirm one accepted bank transfer reaches success, the recipient matches, the customer ledger moves to paid exactly once and the fee wallet debit agrees with the provider record. Confirm the commercial fee schedule separately before enabling production.

## Follow-up with the source wallet selected

At 11:39 UTC the signed-in Ogabassey dashboard was mistakenly treated as a test dashboard. The Test Mode Active label was hidden. The API settings showed live-prefixed keys, so treat the earlier save as potentially live. Under Set Interest and Fees, Wallet User was already selected. The dashboard confirmed a save with interest fields unchanged, and reopening the form showed Wallet User. The alternative Business Owner selector offered only Expense Profile (Main). API Profile (Main) was absent. The alternate selection was discarded. The dashboard displayed the general API host, while the integration used the dedicated staging host. The dashboard save does not establish that staging applied the selection.

After reconciling the first refusal, a fresh synthetic batch made exactly one new ₦6,500 bank POST from API Profile (Main) on staging. PiggyVest returned HTTP 400 for insufficient transfer fee wallet funds. The revised handler recorded failed, with ₦6,500 requested and ₦0 paid. No retry was made. Both reference lookups returned 404, wallet history showed no matching transaction and the balance stayed ₦7,000. No outbound fee amount was returned. Do not interpret the unchanged balance as evidence of a zero tariff. Ask PiggyVest to confirm the effective staging fee payer and the outbound tariff for this amount before testing again.

## Wallet identity check and third sandbox attempt

The signed-in dashboard showed 41 wallets. Its API Profile (Main) was created on 22 October and had ₦0 with no transactions. The configured test key matched the expected staging business ID. Its API Profile (Main) was created on 9 September and held ₦7,000. None of the 77 API wallet IDs matched the dashboard wallet ID. The shared name does not establish a shared ledger or fee setting.

After checking both earlier references, a fresh local customer request and owner approval sent one ₦6,500 transfer to the same funded staging wallet's test beneficiary at 11:49:55 UTC. PiggyVest declined it with HTTP 400 for insufficient fee wallet funds. The local payout was failed with ₦0 paid. History contained no matching transaction, reference lookup returned 404, and the staging balance remained ₦7,000. The outbound fee remains unknown. Verify the dashboard wallet ID and sandbox API binding before testing the dashboard setting again.

## Funding Expense Profile directly on staging

The staging API returned one expense wallet for GET /api/v1/wallet/expense/wallet-type. The earlier list used the api wallet type, which excluded expense profiles. A direct lookup confirmed that Expense Profile (Main) was active and owned by the same staging business and branch as API Profile (Main). The test endpoint POST /api/v1/transfer/test/funding accepted 50,000 kobo. The initial balance read was stale. The expense ledger then showed a successful ₦500 credit at 12:24:17 UTC, with ₦0 funding charge.

A new synthetic two-order request passed the customer and owner checks. The application submitted one ₦6,500 bank transfer at 12:24:34 UTC. PiggyVest returned HTTP 202. Both scoped and unscoped status queries initially returned HTTP 404 with processing_status set to initiated. Keep the request locked and requery the original reference. Never send a replacement while the transfer remains unresolved.

At 12:29:44 UTC, both queries still returned initiated with no posted transaction. The API wallet held ₦7,000 and the expense wallet held ₦500. The isolated customer record showed ₦6,500 requested and ₦0 paid. No outbound charge was available.

At 14:42 UTC the same reference still returned initiated. Both balances remained unchanged and neither wallet had an approval workflow assigned. No replacement was sent. The subsequent application change checks both configured wallets before approval and leaves unresolved transfers locked. Only local tests cover this change.
