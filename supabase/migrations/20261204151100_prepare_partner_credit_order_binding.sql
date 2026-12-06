-- Metadata-only changes on the accepted-order table. The original settlement
-- constraint stays in force through the backfill and later validation.
SET LOCAL lock_timeout = '3s';

ALTER TABLE private.accepted_partner_orders
  ADD COLUMN on_credit boolean NOT NULL DEFAULT false,
  ADD COLUMN prepaid_submission_id uuid,
  ADD CONSTRAINT accepted_partner_order_submission_fk
    FOREIGN KEY (submission_id) REFERENCES private.partner_order_submissions (id) NOT VALID,
  ADD CONSTRAINT accepted_partner_order_prepaid_fk
    FOREIGN KEY (prepaid_submission_id) REFERENCES private.partner_order_settlements (submission_id) NOT VALID,
  ADD CONSTRAINT accepted_partner_order_prepaid_key_matches
    CHECK (prepaid_submission_id IS NOT DISTINCT FROM
      CASE WHEN NOT on_credit THEN submission_id END) NOT VALID;

-- Preserve the existing prepaid writer's insert contract.
CREATE FUNCTION private.set_accepted_partner_order_prepaid_key()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.prepaid_submission_id := CASE WHEN NOT NEW.on_credit THEN NEW.submission_id END;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.set_accepted_partner_order_prepaid_key()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER set_accepted_partner_order_prepaid_key
  BEFORE INSERT OR UPDATE ON private.accepted_partner_orders
  FOR EACH ROW EXECUTE FUNCTION private.set_accepted_partner_order_prepaid_key();
