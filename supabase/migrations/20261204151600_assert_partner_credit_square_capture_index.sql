-- Credit handoff uses ON CONFLICT without a target to cover the quote,
-- order, attempt and Square reference keys. Fail migration verification if
-- the concurrent Square reference index is not enforcing uniqueness.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_index
    WHERE indexrelid = to_regclass('private.partner_credit_square_reference_uidx')
      AND indrelid = 'private.partner_order_submissions'::regclass
      AND indisunique AND indisready AND indisvalid AND indislive
  ) THEN
    RAISE EXCEPTION 'Partner credit requires a valid Square capture uniqueness index';
  END IF;
END;
$$;
