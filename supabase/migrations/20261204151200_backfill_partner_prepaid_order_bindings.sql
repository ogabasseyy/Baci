-- Separate transaction from the table alteration. New prepaid writes already
-- populate the key via the trigger. Existing rows can be backfilled under
-- row-level locks while reads and inserts continue.
SET LOCAL lock_timeout = '3s';

UPDATE private.accepted_partner_orders
SET prepaid_submission_id = submission_id
WHERE NOT on_credit AND prepaid_submission_id IS NULL;
