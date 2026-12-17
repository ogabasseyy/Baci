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
