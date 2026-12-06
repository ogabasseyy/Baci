-- disable-transaction
-- Credit intake is installed by the next migration. Build its unique index
-- without blocking writes for existing prepaid submissions.
-- A failed concurrent build can leave an invalid index. A completed build
-- can also be retried if migration history was unavailable at registration.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_index
    WHERE indexrelid = to_regclass('private.partner_credit_square_reference_uidx')
      AND NOT indisvalid
  ) THEN
    PERFORM set_config('lock_timeout', '3s', true);
    DROP INDEX private.partner_credit_square_reference_uidx;
  END IF;
END;
$$;

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS partner_credit_square_reference_uidx
ON private.partner_order_submissions (
  merchant_id, connection_id, (submission->>'square_payment_reference')
)
WHERE submission->>'settlement_method' = 'ship_on_credit';
