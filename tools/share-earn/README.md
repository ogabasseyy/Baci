# Share & Earn pilot

Ogabassey customers claim their code on the web. Existing code holders can check commissions and select **Request payout** in Wallet on web or mobile. The minimum is ₦5,000 in available commissions, with no deposit required. Apply the migration before deploying the web changes. No products are enabled by default. The commission ledger records amounts payable by Ogabassey. It never credits customer wallet balances. Staff handle payments and refunds separately.

## Configure a gift

Use a restricted database operator session. Confirm costs in naira, select an active simple accessory with unlimited inventory and verify fulfilment can pack it. Supply the device and accessory UUIDs and the approved direct cost allowance as psql variables.

```sql
insert into private.share_gifts (merchant_id, product_id, gift_id, direct_cost)
select id, :'device', :'accessory', :'direct_cost'
from public.merchants where slug = 'ogabassey';
```

Check private.share_offers for the resulting rule. Delete the rule to stop new referrals for that product. Existing commissions retain their economics. For mixed carts the eligible product with the lowest UUID wins, then its lowest-priced unit. One gift and one commission per order. The commission is 10% of that unit's price less catalogue or variant cost, gift cost and the fixed direct cost allowance. Keep the product costs current. Missing variant costs block checkout with that gift code.

## Staff review

1. Use the existing return_requests queue to review refund requests. Check the order, payment and accessory. Record approved or rejected promptly. After a confirmed payment reversal, record refunded with the actual refund_amount in naira. Record completed with an explicit zero refund for a repair or replacement. Missing or negative completed refund amounts hold the commission for review. A partial refund reduces the qualifying margin by the recorded amount, down to zero.
2. The merchant owner opens **Dashboard → Wallet → Commission payouts** on web or **Menu → Payout Settings → Commission payouts** on mobile. Review the referrer, order numbers, amounts and masked bank details. The queue shows up to 100 batches with open requests first. Review and reconcile existing manual payments before enabling the new queue. Never send a second transfer outside the queue.
3. If the account is missing, the referrer must verify it in Wallet and choose **Use for payouts**. This requires a verified primary wallet identity, with no funding requirement. Only the account that matches the stored verification fingerprint can be enrolled. No operator can choose the destination.
4. **Reject** releases eligible commissions so the customer can request them again. **Approve & Pay** followed by **Confirm payment** submits one bank transfer from the configured business wallet. The server checks eligibility again, including returns and the amount shown. A held batch cannot be approved. Once claimed, neither approval nor rejection can be repeated.
5. Use **Check status** on processing rows. Refresh alone reads recorded states. Only a matching successful PiggyVest status updates the underlying commissions to paid. The batch reference is `commission-<batch UUID>`. Each order records that reference with its own order ID suffix. A failed payment requires manual reconciliation. Timeouts, missing records and mismatches stay in processing. Check with PiggyVest using the original reference, including if a process stopped between claim and submission. Never clear a claim or submit a replacement based on a timeout. Review late returns separately.

## Commission configuration

Apply the primary wallet, Share & Earn and refund account migrations before `20261217170000_commission_payouts.sql`. Then apply `20261217180000_share_earn_return_holds.sql` followed by `20261217190000_share_earn_order_lifecycle.sql`. Use the existing restricted primary wallet executor and Paystack verification configuration. Set server-only `COMMISSION_DESTINATION_KEY` to a dedicated random 32-byte key encoded as 64 hex characters. Keep this key stable, separate from the fingerprint secret. Any key rotation requires re-encryption of stored destinations before cutover.

Set two distinct server-only IDs from the same business, branch and environment. Use `PIGGYVEST_COMMISSION_WALLET_ID` for the business API wallet and `PIGGYVEST_COMMISSION_EXPENSE_WALLET_ID` for its Expense Profile. Select Business Owner and that same Expense Profile in PiggyVest’s fee settings. The provider controls fee routing. Setting the IDs in Baci does not change the provider setting.

Fund the API wallet for the full commission and the Expense Profile for fees. Approval checks both wallets before claiming a request. A positive fee balance is not a quote or a guarantee of sufficient funds. No automatic top-up or fee deduction from customer earnings occurs. Resolve wallet warnings before approving again. After submission, only check the original reference.

For staging, set `PIGGYVEST_COMMISSION_PAYOUTS=test` and `REFUND_ACCOUNT_VERIFICATION=test`. A missing approval flag blocks new transfers. Status checks can still run with the primary runtime in recovery mode. Bank names must match across the Paystack and PiggyVest lists. Ambiguous mappings block approval.

Before a separately authorized live test, verify the production wallet IDs, payout permissions and fee payer. Check both wallet debits and the beneficiary credit for that test before opening general payouts. The December staging bank transfer remained unresolved at last check. Production requires explicit `live` settings for both features and the production primary wallet runtime. Never use customer or savings wallets as the commission source.

## Local verification

Use a fresh disposable PostgreSQL cluster only. The fixture creates mock roles and a minimal schema. Run fixture.sql, then supabase/migrations/20261217103000_share_earn.sql and supabase/migrations/20261217180000_share_earn_return_holds.sql, followed by supabase/migrations/20261217190000_share_earn_order_lifecycle.sql, then smoke.sql with psql -X -v ON_ERROR_STOP=1. Before activation, run a staging checkout on the full schema with two accounts, inspect the zero-price packing line, retry the order, verify a refund hold and confirm a test settlement without sending funds.

## Optional Paystack refund-account verification

Apply `20261217121500_refund_account.sql` after primary wallet onboarding and `20261218080000_refund_wallet_identity.sql` before enabling verification. This screen is hidden by default. It only registers ownership evidence for one account per verified primary wallet. It cannot initiate a refund or a transfer, and it does not alter original-source refunds.

- Confirm activation, use for refunds, fees and the callback format with Paystack before enabling production. Use the existing signed payments webhook. Keep REFUND_ACCOUNT_VERIFICATION unset unless deliberately testing or activating. The test setting requires staging and a test key. The live setting requires production and a live key. The drain setting accepts outstanding callbacks while blocking new requests.
- A customer re-enters their BVN with consent. The server looks up the wallet customer by the integration and customer IDs. It uses the PiggyVest contact details and submitted BVN to reproduce the original wallet fingerprint. Changing the storefront profile does not change this check. Only a single matching provider customer and a matching fingerprint permit dispatch to Paystack with the current confirmed email. Missing or inconsistent provider details require review. Three mismatches in an hour block more attempts for that window. Never ask for a BVN by email or chat.
- The signed event must match the customer code, bank, and masked BVN and account digits. The illustrated Paystack masks show the first and last three digits. Unrecognised events cannot approve an account. Before activation, confirm that real callbacks follow this contract. Use a single identification flow per Paystack customer, since the documented event has no attempt identifier.
- A timeout, incomplete callback or declined registration requires staff reconciliation with Paystack. Do not repeat a potentially charged submission or manually approve a masked match. The verification record stores a keyed commitment to the complete destination. Commission enrollment separately stores the account number encrypted with AES-256-GCM and bound to that commitment. The server checks the full number again before payment. No BVN is stored.

For the commission test, use the Share & Earn fixture with merchants.user_id (uuid), customers.first_name and customers.last_name (text), the primary onboarding migration, refund account migration and commission migration. Run payout.sql with ON_ERROR_STOP enabled. It rolls back synthetic requests.

For local tests, run refund-account.sql in a disposable database with the primary onboarding, refund account and refund wallet identity migrations installed. The fixture assumes a local database owner and minimal customers and merchants tables. It rolls back its synthetic data.
