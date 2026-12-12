SET LOCAL lock_timeout = '3s';

ALTER TABLE private.partner_order_submissions
  VALIDATE CONSTRAINT partner_credit_invoice_reference_format;
