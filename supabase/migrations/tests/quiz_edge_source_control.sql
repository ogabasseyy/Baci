-- Exercise the source snapshot under rollback in a disposable database.
BEGIN;
SET LOCAL session_replication_role = replica;
DO $test$
DECLARE
  e uuid := gen_random_uuid();
  merchant uuid := gen_random_uuid();
  banned uuid := gen_random_uuid();
  customer uuid := gen_random_uuid();
  deleted uuid := gen_random_uuid();
  snapshot jsonb;
BEGIN
  INSERT INTO public.quiz_events(id,merchant_id,slug,title,status,mode,contract_version,
    rules_version,backend_mode,expected_room_count,admission_settlement_version,
    starts_at,ends_at,live_window_seconds,claim_window_seconds,compliance_verified,
    regulatory_basis,regulatory_jurisdiction,regulatory_evidence_ref)
  VALUES(e,merchant,'source-control-fixture','Source control fixture','active','live',2,
    'instant-v2','edge_rooms',1,'v2_edge_manifest',now(),now()+interval '2 minutes',
    120,60,true,'free_skill_competition','Nigeria','fixture');
  IF public.read_quiz_edge_source_control_v2(e) IS NOT NULL THEN
    RAISE EXCEPTION 'unprovisioned event was certified';
  END IF;
  INSERT INTO private.quiz_edge_event_manifests(event_id,admission_settlement_version,expected_room_ids)
    VALUES(e,'v2_edge_manifest',ARRAY[e::text||':room-0000']);
  INSERT INTO auth.users(id,banned_until) VALUES(banned, now()+interval '1 hour');
  INSERT INTO public.customers(id,user_id,merchant_id,email,first_name,last_name)
    VALUES(customer,banned,merchant,'source-control@example.invalid','Test','Customer');
  INSERT INTO public.quiz_deleted_customer_tombstones(customer_id,merchant_id) VALUES(deleted,merchant);
  snapshot := public.read_quiz_edge_source_control_v2(e);
  IF snapshot IS NULL OR (snapshot->>'confirmedAtMs') IS NULL OR NOT ((snapshot->'blockedCustomerKeys') ? (e::text||':'||customer::text))
     OR NOT ((snapshot->'deletedCustomerIds') ? deleted::text)
     OR (snapshot->>'admissionClosed')::boolean
     OR abs((snapshot->>'confirmedAtMs')::bigint - (extract(epoch FROM statement_timestamp())*1000)::bigint) > 1
  THEN RAISE EXCEPTION 'missing ban, deletion or source timestamp'; END IF;
  UPDATE public.quiz_events SET status='completed' WHERE id=e;
  snapshot := public.read_quiz_edge_source_control_v2(e);
  IF (snapshot->>'admissionClosed')::boolean IS DISTINCT FROM true OR (snapshot->>'cancelled')::boolean IS DISTINCT FROM false
    THEN RAISE EXCEPTION 'completion must close admission without cancelling prizes'; END IF;
  IF has_function_privilege('authenticated','public.read_quiz_edge_source_control_v2(uuid)','EXECUTE')
    OR has_function_privilege('anon','public.read_quiz_edge_source_control_v2(uuid)','EXECUTE')
    OR has_function_privilege('service_role','public.read_quiz_edge_source_control_v2(uuid)','EXECUTE')
    OR NOT has_function_privilege('quiz_edge_batch_worker','public.read_quiz_edge_source_control_v2(uuid)','EXECUTE')
    THEN RAISE EXCEPTION 'source snapshot must be private'; END IF;
END;
$test$;
ROLLBACK;
