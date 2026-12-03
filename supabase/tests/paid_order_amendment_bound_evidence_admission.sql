\set ON_ERROR_STOP on
\ir fixtures/paid-order-amendments/verified-funding-setup.inc.sql
BEGIN;

DO $$
DECLARE
  fixture jsonb;
  v_order_id uuid;
  v_merchant_id uuid;
  quote jsonb;
  selection jsonb;
  candidates jsonb;
  original_bank_account_id uuid;
BEGIN
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  fixture := pg_temp.verified_funding_fixture('credit_direct');
  v_order_id := (fixture->>'order')::uuid;
  v_merchant_id := (fixture->>'merchant')::uuid;
  UPDATE private.paid_order_amendment_config
  SET staff_tender_enabled = true, version = version + 1
  WHERE merchant_id = v_merchant_id;

  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',fixture->>'actor',true);
  selection := jsonb_build_object(
    'lineId',fixture->>'line',
    'replacement',jsonb_build_object('kind','variant','id',fixture->>'variant')
  );
  candidates := public.search_paid_order_amendment_replacements(v_order_id,
    (fixture->>'line')::uuid,'Pop 20');
  IF public.read_paid_order_amendment_workspace(v_order_id)->>'canStart' IS DISTINCT FROM 'true'
    OR jsonb_array_length(candidates) <> 1
    OR candidates#>>'{0,id}' IS DISTINCT FROM fixture->>'variant' THEN
    RAISE EXCEPTION 'Matching bound transfer did not preserve its replacement candidate';
  END IF;
  quote := public.preview_paid_order_amendment(v_order_id,selection);
  IF jsonb_array_length(quote->'bankEvidence') <> 1 OR quote ? 'canRecordStaffTopUp' THEN
    RAISE EXCEPTION 'Matching bound transfer was not the sole payment option';
  END IF;

  UPDATE private.paid_order_bank_evidence SET collection_method = 'pos'
  WHERE id = (fixture->>'bankEvidenceId')::uuid;
  UPDATE private.paid_order_amendment_config
  SET verified_cash_pos_enabled = false, staff_tender_enabled = true,
    bank_evidence_cutover = statement_timestamp() - interval '1 second'
  WHERE merchant_id = v_merchant_id;
  candidates := public.search_paid_order_amendment_replacements(v_order_id,
    (fixture->>'line')::uuid,'Pop 20');
  IF public.read_paid_order_amendment_workspace(v_order_id)->>'canStart' IS DISTINCT FROM 'false'
    OR candidates IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'Disabled POS evidence left an unpayable replacement advertised';
  END IF;
  quote := public.preview_paid_order_amendment(v_order_id,selection);
  IF quote->'bankEvidence' IS DISTINCT FROM '[]'::jsonb
    OR quote ? 'canRecordStaffTopUp' THEN
    RAISE EXCEPTION 'Disabled POS evidence did not block the fallback staff tender';
  END IF;
  BEGIN
    PERFORM public.confirm_paid_order_amendment(v_order_id,jsonb_build_object(
      'previewId',quote->>'previewId','customerAgreed',true,
      'reason','Synthetic disabled POS rejection','idempotencyKey','bound-evidence-disabled-pos',
      'staffTopUp',jsonb_build_object('method','pos','receiptReference','SECOND-REGISTER-123')));
    RAISE EXCEPTION 'Fallback staff tender bypassed unusable bound POS evidence';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'scenario_disabled' THEN RAISE; END IF;
  END;
  IF NOT EXISTS (
    SELECT 1 FROM private.paid_order_bank_evidence
    WHERE id = (fixture->>'bankEvidenceId')::uuid AND bound_order_id = v_order_id
      AND allocation IS NULL AND collection_method = 'pos'
  ) OR EXISTS (
    SELECT 1 FROM private.paid_order_bank_evidence
    WHERE bound_order_id = v_order_id AND id <> (fixture->>'bankEvidenceId')::uuid
      AND collection_method = 'pos'
  ) THEN
    RAISE EXCEPTION 'Rejected staff tender allocated a duplicate POS receipt';
  END IF;

  UPDATE private.paid_order_bank_evidence
  SET amount_minor = 1500000
  WHERE id = (fixture->>'bankEvidenceId')::uuid;
  candidates := public.search_paid_order_amendment_replacements(v_order_id,
    (fixture->>'line')::uuid,'Pop 20');
  IF public.read_paid_order_amendment_workspace(v_order_id)->>'canStart' IS DISTINCT FROM 'false'
    OR candidates IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'A mismatched bound transfer left an unpayable replacement advertised';
  END IF;
  quote := public.preview_paid_order_amendment(v_order_id,selection);
  IF quote->'bankEvidence' IS DISTINCT FROM '[]'::jsonb
    OR quote ? 'canRecordStaffTopUp' THEN
    RAISE EXCEPTION 'A mismatched bound transfer was offered as a payment option';
  END IF;
  BEGIN
    PERFORM public.confirm_paid_order_amendment(v_order_id,jsonb_build_object(
      'previewId',quote->>'previewId','customerAgreed',true,
      'reason','Synthetic mismatch rejection','idempotencyKey','bound-evidence-mismatch'));
    RAISE EXCEPTION 'A mismatched bound transfer was accepted without matching tender';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'bank_evidence_required' THEN RAISE; END IF;
  END;

  IF position('(bound_order_id, direction, allocation)' IN pg_get_indexdef(
    'private.paid_order_bank_evidence_bound_order_id_direction_allocation_idx'::regclass)) = 0 THEN
    RAISE EXCEPTION 'Bound-order evidence lookup index is missing its query columns';
  END IF;

  fixture := pg_temp.verified_funding_fixture('credit_direct');
  v_order_id := (fixture->>'order')::uuid;
  v_merchant_id := (fixture->>'merchant')::uuid;
  UPDATE private.paid_order_amendment_config SET staff_tender_enabled = true
  WHERE merchant_id = v_merchant_id;
  DELETE FROM private.paid_order_bank_evidence
  WHERE id = (fixture->>'bankEvidenceId')::uuid;
  SELECT config.bank_account_id INTO STRICT original_bank_account_id
  FROM private.paid_order_amendment_config config WHERE config.merchant_id = v_merchant_id;
  UPDATE private.paid_order_amendment_config SET bank_account_id = NULL,
    bank_evidence_cutover = statement_timestamp() - interval '1 second'
  WHERE merchant_id = v_merchant_id;
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',fixture->>'actor',true);
  selection := jsonb_build_object(
    'lineId',fixture->>'line',
    'replacement',jsonb_build_object('kind','variant','id',fixture->>'variant')
  );
  candidates := public.search_paid_order_amendment_replacements(v_order_id,
    (fixture->>'line')::uuid,'Pop 20');
  IF public.read_paid_order_amendment_workspace(v_order_id)->>'canStart' IS DISTINCT FROM 'false'
    OR candidates IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'Staff tender without an active bank account left a replacement advertised';
  END IF;
  quote := public.preview_paid_order_amendment(v_order_id,selection);
  IF quote ? 'canRecordStaffTopUp' OR quote->'bankEvidence' IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'Staff tender without an active bank account was offered as a payment option';
  END IF;
  BEGIN
    PERFORM public.confirm_paid_order_amendment(v_order_id,jsonb_build_object(
      'previewId',quote->>'previewId','customerAgreed',true,
      'reason','Synthetic missing-account rejection','idempotencyKey','bound-evidence-no-account'));
    RAISE EXCEPTION 'Staff tender without an active bank account was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'bank_evidence_required' THEN RAISE; END IF;
  END;

  UPDATE private.paid_order_amendment_config SET bank_account_id = original_bank_account_id,
    bank_evidence_cutover = statement_timestamp() + interval '1 hour'
  WHERE merchant_id = v_merchant_id;
  candidates := public.search_paid_order_amendment_replacements(v_order_id,
    (fixture->>'line')::uuid,'Pop 20');
  IF public.read_paid_order_amendment_workspace(v_order_id)->>'canStart' IS DISTINCT FROM 'false'
    OR candidates IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'Staff tender before its bank-evidence cutover left a replacement advertised';
  END IF;
  quote := public.preview_paid_order_amendment(v_order_id,selection);
  IF quote ? 'canRecordStaffTopUp' OR quote->'bankEvidence' IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'Staff tender before its bank-evidence cutover was offered as a payment option';
  END IF;
END;
$$;

ROLLBACK;
