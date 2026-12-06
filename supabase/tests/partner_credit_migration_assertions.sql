DO $$
BEGIN
  IF (SELECT filenode FROM partner_credit_original_heap) IS DISTINCT FROM
    pg_relation_filenode('private.accepted_partner_orders'::regclass) THEN
    RAISE EXCEPTION 'Partner credit migration rewrote the accepted-order heap';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM private.accepted_partner_orders
    WHERE submission_id = '7a100000-0000-4000-8000-000000000081'
      AND NOT on_credit AND prepaid_submission_id = submission_id
  ) THEN
    RAISE EXCEPTION 'Legacy prepaid binding did not survive the credit migration';
  END IF;
  BEGIN
    DELETE FROM private.partner_order_settlements
    WHERE submission_id = '7a100000-0000-4000-8000-000000000081';
    RAISE EXCEPTION 'Legacy prepaid binding no longer protects its settlement';
  EXCEPTION WHEN foreign_key_violation THEN
    IF SQLERRM NOT LIKE '%accepted_partner_order_prepaid_fk%' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'Partner credit migration preserved the heap and legacy settlement constraint';
END;
$$;
