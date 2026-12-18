-- Enforce the invoice-safe reference on credit submissions only.
-- A separate migration validates existing rows without holding this DDL lock.
SET LOCAL lock_timeout = '3s';

ALTER TABLE private.partner_order_submissions
  ADD CONSTRAINT partner_credit_invoice_reference_format
  CHECK (
    submission->>'settlement_method' IS DISTINCT FROM 'ship_on_credit'
    OR partner_order_id ~ '^[A-Za-z0-9_.:/-]{1,128}$'
  ) NOT VALID;
