-- Keep late unapplied transfers on their source account after recovery
-- cancellation even when the order was only partially paid.
CREATE FUNCTION private.prevent_partial_cancelled_unapplied_return_rotation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.bank_account_id IS DISTINCT FROM NEW.bank_account_id AND EXISTS (
    SELECT 1
    FROM private.paid_order_bank_evidence entry
    JOIN public.orders o ON o.id = entry.order_id
    WHERE entry.merchant_id = OLD.merchant_id
      AND entry.account_id = OLD.bank_account_id
      AND entry.direction = 'incoming'
      AND entry.allocation = 'unapplied'
      AND o.merchant_id = entry.merchant_id
      AND o.cancelled_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'bank_return_claim_open';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.prevent_partial_cancelled_unapplied_return_rotation()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER paid_order_cancelled_unapplied_rotation_guard
BEFORE UPDATE OF bank_account_id ON private.paid_order_amendment_config
FOR EACH ROW EXECUTE FUNCTION private.prevent_partial_cancelled_unapplied_return_rotation();
