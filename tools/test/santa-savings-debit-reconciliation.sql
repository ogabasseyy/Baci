SET LOCAL ROLE service_role;
DO $$
DECLARE
  merchant uuid := '10000000-0000-4000-8000-000000000001';
  shopper uuid := '20000000-0000-4000-8000-000000000003';
  today date := (clock_timestamp() AT TIME ZONE 'Africa/Lagos')::date;
  goal uuid;
  txn uuid;
  contribution uuid;
  review uuid;
  wallet_ledger uuid := gen_random_uuid();
  reference text;
  period date;
  prepared jsonb;
  claims jsonb;
  candidate jsonb;
BEGIN
  IF has_function_privilege('authenticated', 'public.claim_stale_santa_debit_reviews()', 'EXECUTE')
    OR has_function_privilege('anon', 'public.finish_santa_debit_review(uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Only the worker must access Santa debit reviews';
  END IF;
  SELECT e.goal_id INTO STRICT goal FROM public.santa_savings_entries e WHERE e.customer_id=shopper;
  FOR age IN 1..3 LOOP
    period := today - age;
    reference := 'SVG-' || left(replace(goal::text, '-', ''), 12) || '-' || period::text;
    prepared := public.prepare_santa_savings_auto_debit(merchant, goal, shopper, 100,
      'savings:' || goal::text || ':' || period::text, reference,
      (period::timestamp + interval '12 hours') AT TIME ZONE 'Africa/Lagos');
    txn := (prepared->>'transactionId')::uuid;
    UPDATE public.transactions SET updated_at=clock_timestamp()-interval '15 minutes',
      metadata=metadata || '{"santa_dispatch_state":"dispatch_authorized","santa_dispatch_receipt_digest":"synthetic"}'::jsonb
    WHERE id=txn AND age < 3;
  END LOOP;

  claims := public.claim_stale_santa_debit_reviews();
  IF jsonb_array_length(claims) <> 2 OR (SELECT count(*) FROM public.reconciliation_review WHERE resolved_at IS NULL) <> 2 THEN
    RAISE EXCEPTION 'Only old authorized pairs must have a durable review before verification';
  END IF;
  IF public.claim_stale_santa_debit_reviews() <> '[]'::jsonb THEN
    RAISE EXCEPTION 'A concurrent or immediate worker must not repeat the lookup';
  END IF;

  candidate := claims->0;
  review := (candidate->>'reviewId')::uuid;
  txn := (candidate->>'transactionId')::uuid;
  SELECT id INTO STRICT contribution FROM public.customer_savings_contributions WHERE transaction_id=txn;
  IF public.finish_santa_debit_review(review, 'settled') THEN
    RAISE EXCEPTION 'A verified success must first have a completed contribution';
  END IF;
  INSERT INTO public.customer_wallet_transactions (id, customer_id, merchant_id, source_type, source_id, type)
    VALUES (wallet_ledger, shopper, merchant, 'wallet_topup', txn, 'credit');
  IF public.finish_santa_debit_review(review, 'failed') THEN
    RAISE EXCEPTION 'Existing wallet credit must prevent a failed outcome from becoming terminal';
  END IF;
  UPDATE public.customer_savings_contributions SET status='completed', wallet_transaction_id=wallet_ledger WHERE id=contribution;
  IF NOT public.finish_santa_debit_review(review, 'settled') THEN
    RAISE EXCEPTION 'Existing settlement markers must close the review';
  END IF;

  candidate := claims->1;
  review := (candidate->>'reviewId')::uuid;
  txn := (candidate->>'transactionId')::uuid;
  IF NOT public.finish_santa_debit_review(review, 'failed') THEN
    RAISE EXCEPTION 'A verified failure with no wallet credit should close the original attempt';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.transactions WHERE id=txn AND status='failed' AND gateway_reference=candidate->>'reference')
    OR NOT EXISTS (SELECT 1 FROM public.customer_savings_contributions WHERE transaction_id=txn
      AND status='failed' AND idempotency_key=candidate->>'idempotencyKey') THEN
    RAISE EXCEPTION 'A failed payment must retain both canonical keys';
  END IF;
END;
$$;
RESET ROLE;
