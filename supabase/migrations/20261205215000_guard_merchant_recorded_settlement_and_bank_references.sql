-- A merchant selects either all merchant-recorded scenarios or the legacy
-- families. Mixing them would silently route legacy orders to recorded deltas.
CREATE FUNCTION private.valid_paid_order_amendment_settlement_family(p_scenarios text[])
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT NOT private.merchant_recorded_amendments_enabled(p_scenarios)
    OR NOT EXISTS (SELECT 1 FROM unnest(p_scenarios) s
      WHERE (s LIKE 'merchant_recorded:%') IS NOT TRUE);
$$;
REVOKE ALL ON FUNCTION private.valid_paid_order_amendment_settlement_family(text[])
  FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE private.paid_order_amendment_config
  ADD CONSTRAINT paid_order_amendment_settlement_family
  CHECK (private.valid_paid_order_amendment_settlement_family(scenarios));

-- The two bank-reference writers take the same merchant-scoped, canonical
-- reference lock after the order lock. Each checks the other ledger.
CREATE FUNCTION private.lock_paid_order_bank_reference(p_merchant_id uuid,p_reference text)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
  SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'baci_order_bank_reference:' || p_merchant_id || ':' || upper(btrim(p_reference)),0));
$$;
REVOKE ALL ON FUNCTION private.lock_paid_order_bank_reference(uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE INDEX paid_order_bank_evidence_canonical_ref_idx
  ON private.paid_order_bank_evidence (merchant_id,upper(btrim(bank_transaction_id)))
  WHERE collection_method = 'bank_transfer';

CREATE OR REPLACE FUNCTION private.prevent_merchant_delta_pos_receipt_reuse()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.method = 'pos' THEN
    PERFORM private.lock_paid_order_pos_receipt(NEW.merchant_id,NEW.receipt_reference);
    IF EXISTS (SELECT 1 FROM private.paid_order_bank_evidence e
      WHERE e.merchant_id = NEW.merchant_id AND e.collection_method = 'pos'
        AND e.bank_transaction_id = 'tender:pos:' || NEW.receipt_reference) THEN
      RAISE EXCEPTION 'amendment_delta_receipt_used';
    END IF;
  ELSIF NEW.method = 'bank_transfer' THEN
    PERFORM private.lock_paid_order_bank_reference(NEW.merchant_id,NEW.receipt_reference);
    IF EXISTS (SELECT 1 FROM private.paid_order_bank_evidence e
      WHERE e.merchant_id = NEW.merchant_id AND e.collection_method = 'bank_transfer'
        AND upper(btrim(e.bank_transaction_id)) = NEW.receipt_reference) THEN
      RAISE EXCEPTION 'amendment_delta_receipt_used';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.prevent_merchant_delta_pos_receipt_reuse()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.validate_paid_order_pos_receipt_reference()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  reference text;
BEGIN
  IF NEW.collection_method = 'pos' AND NEW.bank_transaction_id LIKE 'tender:pos:%' THEN
    reference := substring(NEW.bank_transaction_id FROM length('tender:pos:') + 1);
    IF reference !~ '^[A-Za-z0-9][A-Za-z0-9_.:/-]{7,99}$' THEN
      RAISE EXCEPTION 'invalid_amendment_confirmation' USING ERRCODE = '22023';
    END IF;
    PERFORM private.lock_paid_order_pos_receipt(NEW.merchant_id,reference);
    IF EXISTS (SELECT 1 FROM private.paid_order_merchant_deltas d
      WHERE d.merchant_id = NEW.merchant_id AND d.method = 'pos'
        AND d.receipt_reference = upper(reference)) THEN
      RAISE EXCEPTION 'staff_pos_receipt_used';
    END IF;
  ELSIF NEW.collection_method = 'bank_transfer' THEN
    reference := upper(btrim(NEW.bank_transaction_id));
    PERFORM private.lock_paid_order_bank_reference(NEW.merchant_id,reference);
    IF EXISTS (SELECT 1 FROM private.paid_order_merchant_deltas d
      WHERE d.merchant_id = NEW.merchant_id AND d.method = 'bank_transfer'
        AND d.receipt_reference = reference) THEN
      RAISE EXCEPTION 'bank_evidence_requires_reconciliation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
