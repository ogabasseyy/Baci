\set ON_ERROR_STOP on
\ir fixtures/paid-order-amendments/verified-funding-setup.inc.sql
BEGIN;

DO $$
DECLARE
  fixture jsonb;
  order_id uuid;
  v_merchant_id uuid;
  quote jsonb;
  selection jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  fixture := pg_temp.verified_funding_fixture('credit_direct');
  order_id := (fixture->>'order')::uuid;
  v_merchant_id := (fixture->>'merchant')::uuid;
  UPDATE private.paid_order_bank_evidence
  SET amount_minor = 1500000
  WHERE id = (fixture->>'bankEvidenceId')::uuid;
  UPDATE private.paid_order_amendment_config
  SET staff_tender_enabled = true, version = version + 1
  WHERE merchant_id = v_merchant_id;

  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',fixture->>'actor',true);
  selection := jsonb_build_object(
    'lineId',fixture->>'line',
    'replacement',jsonb_build_object('kind','variant','id',fixture->>'variant')
  );
  IF public.read_paid_order_amendment_workspace(order_id)->>'canStart' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Eligible upgrade stopped being available with one conflicting bound transfer';
  END IF;
  quote := public.preview_paid_order_amendment(order_id,selection);
  IF quote->'bankEvidence' IS DISTINCT FROM '[]'::jsonb
    OR quote ? 'canRecordStaffTopUp' THEN
    RAISE EXCEPTION 'Staff tender was offered despite a conflicting bound transfer';
  END IF;
END;
$$;

ROLLBACK;
