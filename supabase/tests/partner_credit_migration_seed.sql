-- Seed one legacy acceptance under the original settlement foreign key.
DO $$
DECLARE
  merchant uuid := '11111111-1111-4111-8111-111111111111';
  quote uuid := '7a100000-0000-4000-8000-000000000080';
  submission uuid := '7a100000-0000-4000-8000-000000000081';
  sale uuid := '7a100000-0000-4000-8000-000000000082';
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  INSERT INTO public.orders (id, merchant_id, source, currency, payment_status)
  VALUES (sale, merchant, 'partner', 'NGN', 'paid');
  INSERT INTO private.partner_delivery_quotes (id, merchant_id, connection_id, expires_at, snapshot)
  VALUES (quote, merchant, 'legacy-credit-migration-fixture', now() + interval '5 minutes', '{}');
  INSERT INTO private.partner_order_submissions (id, merchant_id, connection_id, quote_id,
      partner_order_id, idempotency_hash, submission)
  VALUES (submission, merchant, 'legacy-credit-migration-fixture', quote,
      'legacy-order', repeat('f', 64), '{}');
  INSERT INTO private.partner_payment_captures (submission_id, source, provider_account,
      payment_reference, amount_minor, currency, captured_at)
  VALUES (submission, 'fixture', 'fixture-merchant', 'legacy-payment', 100, 'NGN', now());
  INSERT INTO private.partner_order_settlements (submission_id, source, settlement_account,
      payout_reference, allocation_reference, amount_minor, currency, settled_at)
  VALUES (submission, 'fixture', 'fixture-merchant', 'legacy-payout', 'legacy-allocation', 100, 'NGN', now());
  INSERT INTO private.accepted_partner_orders (submission_id, order_id) VALUES (submission, sale);
END;
$$;

CREATE TEMP TABLE partner_credit_original_heap AS
SELECT pg_relation_filenode('private.accepted_partner_orders'::regclass) AS filenode;
