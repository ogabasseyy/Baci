# Share & Earn sandbox payout · 17 December 2026

**Bank disbursement blocked. No settlement evidence.** One bank POST reached PiggyVest staging at approximately 11:29 UTC. No live funds or settings were used.

## Test boundaries

The customer request used the real share_account function on an isolated PostgreSQL fixture. The customer enrollment and owner review used the application route handlers with synthetic authenticated identities, local database connections and seeded Paystack verification. The test used the public Paystack bank directory. It did not run a new BVN verification, a deployed session or an interactive device session. PiggyVest wallet retrieval, test funding, bank listing, beneficiary lookup, submission, transaction history and reference checks used the staging provider. An initial local guard stopped a dry attempt before the network call. A fresh disposable fixture ran the single submitted request.

## Results

- Two eligible orders contributed ₦5,500 after a partial refund and ₦1,000. The request totaled ₦6,500. The customer had no deposit. A duplicate request was blocked. A customer session could not access the owner queue.
- The test business wallet had no customer owner. A ₦3,000 test credit raised its balance from ₦4,000 to ₦7,000. Its funding record showed zero charge and zero provider charge.
- Paystack lists bank 058 as Guaranty Trust Bank. PiggyVest lists GT Bank. Both sandbox enquiries returned the same beneficiary and account. The implementation now requires an unambiguous listing for this specific alias.
- The owner reviewed and approved the two-order batch. PiggyVest refused the bank POST with HTTP 400 because Expense Profile (Main), the separate transfer-fee wallet, lacked funds. The source still held ₦7,000. The original reference had no matching transaction in wallet history and both scoped and unscoped queries returned 404. No second transfer was submitted.
- The tested build retained the processing lock, with ₦6,500 requested and ₦0 paid. A subsequent local fix records explicit HTTP 400 decline envelopes as failed and keeps them locked. A timeout or 404 alone remains inconclusive. The revised decline path was unit tested only.
- No outbound tariff was returned. The funding charge cannot establish a bank-transfer price. The [fee settings](https://piggyvest.business/docs/api/wallet/transaction-fee) describe payer selection.

## Remaining verification

The sandbox API wallet listing did not include Expense Profile (Main). Obtain a confirmed sandbox-only fee wallet ID or test credits from PiggyVest. Reconcile the rejected attempt before another test. Confirm one accepted bank transfer reaches success, the recipient matches, the customer ledger moves to paid exactly once and the fee wallet debit agrees with the provider record. Confirm the commercial fee schedule separately before enabling production.

## Follow-up with the source wallet selected

At 11:39 UTC the signed-in Ogabassey dashboard showed Test Mode Active. Under Set Interest and Fees, Wallet User was already selected. The dashboard confirmed a save with interest fields unchanged, and reopening the form showed Wallet User. The alternative Business Owner selector offered only Expense Profile (Main). API Profile (Main) was absent. The alternate selection was discarded. The test-mode dashboard displayed the general API host, while the integration used the dedicated staging host. The dashboard save does not establish that staging applied the selection.

After reconciling the first refusal, a fresh synthetic batch made exactly one new ₦6,500 bank POST from API Profile (Main) on staging. PiggyVest returned HTTP 400 for insufficient transfer fee wallet funds. The revised handler recorded failed, with ₦6,500 requested and ₦0 paid. No retry was made. Both reference lookups returned 404, wallet history showed no matching transaction and the balance stayed ₦7,000. No outbound fee amount was returned. Do not interpret the unchanged balance as evidence of a zero tariff. Ask PiggyVest to confirm the effective staging fee payer and the outbound tariff for this amount before testing again.
