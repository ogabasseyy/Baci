\set ON_ERROR_STOP on
BEGIN;
\ir fixtures/paid-order-amendments/settlement-setup.inc.sql

DO $$
DECLARE
  f jsonb := pg_temp.amendment_settlement_seed(5000000);
  v_order_id uuid := (f->>'order')::uuid;
  evidence_id uuid;
  rotated_account uuid := gen_random_uuid();
BEGIN
  -- The positive amendment balance makes the order partially paid before
  -- recovery cancellation, matching the late top-up recovery path.
  PERFORM pg_temp.amendment_action(f,jsonb_build_object(
    'action','cancel_for_recovery','reason','Synthetic partial recovery','idempotencyKey','partial-cancel'));

  IF NOT EXISTS (SELECT 1 FROM public.orders WHERE id = v_order_id
      AND payment_status = 'partially_paid' AND cancelled_at IS NOT NULL) THEN
    RAISE EXCEPTION 'recovery cancellation did not preserve partial payment state';
  END IF;

  evidence_id := pg_temp.amendment_bank(f,5000000);
  IF (pg_temp.amendment_action(f,jsonb_build_object(
      'action','record_top_up','evidenceId',evidence_id,'idempotencyKey','late-partial-transfer'))->>'outcome')
      IS DISTINCT FROM 'unapplied' THEN
    RAISE EXCEPTION 'late transfer was not kept unapplied after recovery cancellation';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM private.paid_order_bank_evidence entry
    JOIN public.orders o ON o.id = entry.order_id
    WHERE entry.id = evidence_id AND entry.account_id = (f->>'bank')::uuid
      AND entry.allocation = 'unapplied' AND o.cancelled_at IS NOT NULL
      AND o.payment_status = 'partially_paid'
  ) THEN
    RAISE EXCEPTION 'fixture did not create cancelled partially-paid unapplied evidence';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'private.paid_order_amendment_config'::regclass
      AND tgname = 'paid_order_cancelled_unapplied_rotation_guard' AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'cancelled partial return account guard was not installed';
  END IF;

  BEGIN
    UPDATE private.paid_order_amendment_config
    SET bank_account_id = rotated_account
    WHERE merchant_id = (f->>'merchant')::uuid;
    RAISE EXCEPTION 'cancelled partial return source account was rotatable' USING ERRCODE = 'P0002';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'bank_return_claim_open' THEN RAISE; END IF;
  END;

  IF NOT EXISTS (SELECT 1 FROM private.paid_order_amendment_config
      WHERE merchant_id = (f->>'merchant')::uuid AND bank_account_id = (f->>'bank')::uuid) THEN
    RAISE EXCEPTION 'failed account rotation changed the configured account';
  END IF;
END;
$$;

ROLLBACK;
