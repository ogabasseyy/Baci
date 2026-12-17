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

1. Use the existing return_requests queue to review refund requests. Check the order, payment and accessory. Record approved or rejected promptly. After a confirmed payment reversal, record refunded with the actual refund_amount in naira. Record completed with zero refund for a repair or replacement. A partial refund reduces the qualifying margin by the recorded amount, down to zero.
2. Check the following queue before paying. Verify delivery, the 14-day window, account ownership, order amendments, payment evidence, fraud indicators and any open complaints. Resolve payment details privately with the verified referrer. Do not use buyer payment details for commission payments.

```sql
select v.order_id, v.order_number, v.handle, h.customer_id, v.amount, v.requested_at
from private.share_status v join private.share_handles h using (merchant_id,handle)
where v.state='requested' order by v.requested_at;
```

3. Use one operator and a unique bank transfer reference per order. Check the bank record for earlier attempts before sending. Record only a confirmed transfer with the exact order, amount and reference.

```sql
update private.share_commissions c
set paid_amount=v.amount, paid_reference=:'reference'
from private.share_status v
where c.order_id=v.order_id and v.order_id=:'order_id'
  and v.state='requested' and v.amount=:'amount' and c.paid_reference is null
returning c.order_id;
```

If zero rows return, reconcile manually before any retry. Late returns on already paid commissions require manual review. Preserve the original transfer record. No automatic customer debit occurs.

## Local verification

Use a fresh disposable PostgreSQL cluster only. The fixture creates mock roles and a minimal schema. Run fixture.sql, then supabase/migrations/20261217103000_share_earn.sql, then smoke.sql with psql -X -v ON_ERROR_STOP=1. Before activation, run a staging checkout on the full schema with two accounts, inspect the zero-price packing line, retry the order, verify a refund hold and confirm a test settlement without sending funds.

## Optional Paystack refund-account verification

Apply 20261217121500_refund_account.sql after primary wallet onboarding. This screen is hidden by default. It only registers ownership evidence for one account per verified primary wallet. It cannot initiate a refund or a transfer, and it does not alter original-source refunds.

- Confirm activation, use for refunds, fees and the callback format with Paystack before enabling production. Use the existing signed payments webhook. Keep REFUND_ACCOUNT_VERIFICATION unset unless deliberately testing or activating. The test setting requires staging and a test key. The live setting requires production and a live key. The drain setting accepts outstanding callbacks while blocking new requests.
- A customer re-enters their BVN with consent. The server reproduces the original wallet setup fingerprint. Changes to name, phone or email can prevent a match. Three mismatches in an hour block more attempts for that window. Never ask for a BVN by email or chat.
- The signed event must match the customer code, bank, and masked BVN and account digits. The illustrated Paystack masks show the first and last three digits. Unrecognised events cannot approve an account. Before activation, confirm that real callbacks follow this contract. Use a single identification flow per Paystack customer, since the documented event has no attempt identifier.
- A timeout, incomplete callback or declined registration requires staff reconciliation with Paystack. Do not repeat a potentially charged submission or manually approve a masked match. No raw bank account or BVN is stored. The account digest is a server-keyed commitment to the complete destination. A future payment integration must compare the complete destination against that commitment, never just the visible suffix. Actual disbursement remains out of scope.

For local tests, run refund-account.sql in a disposable database with the primary onboarding migration and refund account migration installed. The fixture assumes a local database owner and minimal customers and merchants tables. It rolls back its synthetic data.
