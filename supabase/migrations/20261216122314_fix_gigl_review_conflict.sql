CREATE OR REPLACE FUNCTION private.enqueue_gigl_wallet_shipping_charge_review()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  IF NEW.status = 'needs_reconciliation'
     AND (
       TG_OP = 'INSERT'
       OR OLD.status IS DISTINCT FROM 'needs_reconciliation'
     ) THEN
    INSERT INTO public.reconciliation_review (
      issue_type,
      order_id,
      merchant_id,
      reason,
      metadata
    ) VALUES (
      'gigl_wallet_shipping_charge_ambiguous',
      NEW.order_id,
      NEW.merchant_id,
      'Ambiguous GIGL wallet shipping charge requires review',
      jsonb_build_object(
        'charge_id', NEW.id,
        'failure_code', NEW.failure_code,
        'provider_reference', NEW.provider_reference,
        'previous_status', CASE WHEN TG_OP = 'UPDATE' THEN OLD.status ELSE NULL END
      )
    )
    -- The open-order unique index excludes several payment issue types.
    -- Let the applicable unique indexes arbitrate without copying that list.
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.enqueue_gigl_wallet_shipping_charge_review()
  FROM PUBLIC, anon, authenticated;
