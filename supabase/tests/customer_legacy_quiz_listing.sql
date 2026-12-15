-- The authenticated role cannot read compliance evidence, even for its own store.
BEGIN;
SET LOCAL session_replication_role = replica;
INSERT INTO public.customers(id,merchant_id,user_id) VALUES (
 '71500000-0000-4000-8000-000000000001','71500000-0000-4000-8000-000000000002','71500000-0000-4000-8000-000000000003'
);
INSERT INTO public.quiz_events(id,merchant_id,slug,title,status,starts_at,ends_at,
  live_window_seconds,compliance_verified,mode,contract_version,rules_version,
  finalization_state,claim_window_seconds,regulatory_basis,regulatory_jurisdiction,regulatory_evidence_ref,settings)
SELECT ('71500000-0000-4000-8000-00000000001'||n)::uuid,
 '71500000-0000-4000-8000-000000000002','legacy-list-'||n,'Round '||n,
 CASE WHEN n=3 THEN 'draft' ELSE 'active' END,
 '2026-12-15 10:00:00+00','2026-12-15 11:02:00+00',3720,true,'live',
 CASE WHEN n=2 THEN 2 ELSE 1 END,'listing-test','pending',60,
 CASE WHEN n=6 THEN 'state_permit' ELSE 'free_skill_competition' END,
 CASE WHEN n=6 THEN U&'\00A0\FEFF' ELSE 'Nigeria' END,
 CASE WHEN n=5 THEN U&'\00A0\FEFF\0009' ELSE 'private-evidence' END,
 '{"prize_name":"Phone","prize_product_name":"Phone","prize_product_id":"66000000-0000-4000-8000-000000000000","internal":"hidden"}'
FROM generate_series(1,6) n;
INSERT INTO public.quiz_question_slots(id,event_id,slot_index,active)
SELECT gen_random_uuid(),id,1,title <> 'Round 4' FROM public.quiz_events
WHERE merchant_id='71500000-0000-4000-8000-000000000002';
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','71500000-0000-4000-8000-000000000003',true);
DO $$
DECLARE
  merchant uuid := '71500000-0000-4000-8000-000000000002';
  rows jsonb;
BEGIN
  IF has_function_privilege('anon','public.list_customer_legacy_quiz_events(uuid,bigint,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'guest access to customer listing';
  END IF;
  SELECT jsonb_agg(q ORDER BY q.id) INTO rows FROM public.list_customer_legacy_quiz_events(merchant,0,50) q;
  IF jsonb_array_length(rows) IS DISTINCT FROM 3 OR rows->0->>'title' <> 'Round 1'
     OR rows->0->>'compliance_ready' IS DISTINCT FROM 'true'
     OR rows->1->>'compliance_ready' IS DISTINCT FROM 'false'
     OR rows->2->>'compliance_ready' IS DISTINCT FROM 'false'
     OR rows->0->'settings'->>'prize_name' IS DISTINCT FROM 'Phone'
     OR rows::text ~ 'private-evidence|internal|regulatory_' THEN
    RAISE EXCEPTION 'incorrect listing or private data exposed';
  END IF;
  IF EXISTS (SELECT FROM public.list_customer_legacy_quiz_events(merchant,3,50)) THEN
    RAISE EXCEPTION 'incorrect pagination';
  END IF;
  PERFORM set_config('request.jwt.claim.sub','71500000-0000-4000-8000-000000000099',true);
  IF EXISTS (SELECT FROM public.list_customer_legacy_quiz_events(merchant,0,50)) THEN
    RAISE EXCEPTION 'customer binding missing';
  END IF;
END;
$$;
ROLLBACK;
