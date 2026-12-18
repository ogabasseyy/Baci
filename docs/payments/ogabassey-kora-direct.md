# Ogabassey direct Kora checkout

This opt-in connection collects NGN storefront orders into Ogabassey’s Kora account. Kora deducts its processing fee. The proposed direct settlement has no Baci fee and needs owner approval before activation. The direct ledger records gross and verified fee. It never adds cash to the Baci merchant wallet.

## Activation

1. Confirm the live Kora account belongs to Ogabassey Services Limited. Check live NGN collection permissions, limits and the receiving bank in Kora. Confirm the zero Baci fee decision.
2. In the Baci Vercel project, configure the production secret `OGABASSEY_KORAPAY_SECRET_KEY` using the secure environment editor. Never put this key in `KORAPAY_SECRET_KEY`, which serves other merchants. Set `OGABASSEY_KORAPAY_DIRECT_NO_PLATFORM_FEE=true` only for the approved fee policy. Deploy through the normal prebuilt pipeline with the merchant switch still off.
3. Confirm the deployed version, Kora’s hosted redirect domain and webhook delivery to `https://usebaci.com/api/payments/webhook`. Kora signs the data object. Only a matching order payment with a fresh successful provider verification should complete the order.
4. In a controlled window enable Korapay for Ogabassey only. Leave Paystack enabled and preferred. Use an authorized low-value NGN pickup order on the web storefront. Verify the actual debit, order confirmation, inventory and one direct settlement record with the correct fee. Check no Baci merchant wallet credit occurred, including after a webhook retry. Match the net deposit to Kora’s statement and bank settlement. Disable immediately if any check fails.

GIG delivery charges that Baci still needs to retain must use Paystack. Wallet top-ups cannot use the direct account. Native checkout continues to prefer Paystack when both are enabled.

## Pause

Switch off Korapay for Ogabassey. To pause new direct charges at the server, set the direct fee switch to false and redeploy. Retain the dedicated key for outstanding webhooks and payment verification. Never move pending direct orders to the platform account. Reconcile any unresolved payments against the Kora statement before retiring the key.
