-- A provider can report refund movement before its ledger row lands.
-- Keep the order out of the merchant-recorded flow until that review is resolved.
CREATE OR REPLACE FUNCTION private.merchant_recorded_order_funding(o public.orders)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN o.payment_status = 'paid'
      AND o.currency = 'NGN' AND o.total > 0
      AND o.amount_paid IS NOT DISTINCT FROM o.total
      AND NOT EXISTS (SELECT 1 FROM private.paid_order_checkout_claims WHERE order_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM private.paid_order_checkout_capture_exceptions
        WHERE order_id = o.id AND returned_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM private.paid_order_bank_evidence e
        WHERE (e.order_id = o.id AND e.allocation = 'unapplied')
          OR (e.bound_order_id = o.id AND e.allocation IS NULL))
      AND NOT EXISTS (SELECT 1 FROM public.reconciliation_review r
        WHERE r.order_id = o.id AND r.merchant_id = o.merchant_id AND r.resolved_at IS NULL
          AND r.issue_type IN ('provider_refund_outside_cancellation','order_cancellation_refund_requires_review'))
      AND NOT EXISTS (SELECT 1 FROM public.transactions t WHERE t.order_id = o.id
        AND (t.transaction_type = 'refund'
          OR (t.transaction_type = 'payment' AND t.status IN ('pending','processing'))))
    THEN private.paid_order_verified_capture_digest(o.id,o.merchant_id,
      ARRAY(SELECT t.id FROM public.transactions t WHERE t.order_id = o.id
        AND t.transaction_type = 'payment' AND t.status IN ('completed','success') ORDER BY t.id),
      o.total)
  END;
$$;

-- Legacy POS evidence and the new journal reserve the same receipt namespace.
CREATE FUNCTION private.lock_paid_order_pos_receipt(p_merchant_id uuid, p_reference text)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
  SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'baci_order_pos_receipt:' || p_merchant_id || ':' || upper(p_reference),0));
$$;
REVOKE ALL ON FUNCTION private.lock_paid_order_pos_receipt(uuid,text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.prevent_merchant_delta_pos_receipt_reuse()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.method = 'pos' THEN
    PERFORM private.lock_paid_order_pos_receipt(NEW.merchant_id,NEW.receipt_reference);
    IF EXISTS (SELECT 1 FROM private.paid_order_bank_evidence e
      WHERE e.merchant_id = NEW.merchant_id AND e.collection_method = 'pos'
        AND e.bank_transaction_id = 'tender:pos:' || NEW.receipt_reference) THEN
      RAISE EXCEPTION 'amendment_delta_receipt_used';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.prevent_merchant_delta_pos_receipt_reuse()
  FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER merchant_delta_pos_receipt_reuse_guard
BEFORE INSERT ON private.paid_order_merchant_deltas
FOR EACH ROW EXECUTE FUNCTION private.prevent_merchant_delta_pos_receipt_reuse();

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
  END IF;
  RETURN NEW;
END;
$$;
