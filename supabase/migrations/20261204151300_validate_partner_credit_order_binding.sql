-- Run validation after the preparation and backfill transactions commit.
SET LOCAL lock_timeout = '3s';

ALTER TABLE private.accepted_partner_orders
  VALIDATE CONSTRAINT accepted_partner_order_submission_fk,
  VALIDATE CONSTRAINT accepted_partner_order_prepaid_fk,
  VALIDATE CONSTRAINT accepted_partner_order_prepaid_key_matches;
