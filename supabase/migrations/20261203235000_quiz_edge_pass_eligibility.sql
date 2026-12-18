-- Only the caller's own eligible, event-bound identity can be projected.
CREATE OR REPLACE FUNCTION public.get_quiz_edge_pass_subject_v1(p_event_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  rooms text[];
  event public.quiz_events%ROWTYPE;
  customer public.customers%ROWTYPE;
  room_index integer;
  normalized_email text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE='28000'; END IF;
  SELECT expected_room_ids INTO rooms FROM private.quiz_edge_event_manifests
    WHERE event_id=p_event_id AND admission_settlement_version='v2_edge_manifest';
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT e.* INTO event FROM public.quiz_events e WHERE e.id=p_event_id
    AND e.backend_mode='edge_rooms' AND e.contract_version=2 AND e.status IN ('scheduled','active')
    AND e.ends_at > statement_timestamp();
  IF FOUND AND event.mode='test' THEN RETURN NULL; END IF;
  IF NOT FOUND OR NOT COALESCE((public.get_quiz_start_guard_context_v2(p_event_id)->>'found')::boolean,false) THEN
    RAISE EXCEPTION 'quiz_event_not_available' USING ERRCODE='QZ003';
  END IF;
  SELECT c.* INTO customer FROM public.customers c WHERE c.merchant_id=event.merchant_id AND c.user_id=auth.uid()
    AND c.deleted_at IS NULL ORDER BY c.created_at DESC,c.id DESC LIMIT 1;
  IF customer.id IS NULL OR nullif(btrim(customer.username),'') IS NULL OR customer.date_of_birth IS NULL THEN
    RAISE EXCEPTION 'quiz_profile_required' USING ERRCODE='QZ013';
  END IF;
  IF event.mode='live' AND customer.date_of_birth > ((statement_timestamp() AT TIME ZONE 'UTC')::date - interval '18 years')::date THEN
    RAISE EXCEPTION 'quiz_age_restricted' USING ERRCODE='QZ014';
  END IF;
  SELECT public.quiz_normalize_email(u.email) INTO normalized_email FROM auth.users u
    WHERE u.id=auth.uid() AND u.email_confirmed_at IS NOT NULL AND public.quiz_normalize_email(customer.email)=public.quiz_normalize_email(u.email);
  IF normalized_email IS NULL THEN RAISE EXCEPTION 'verified_email_required' USING ERRCODE='42501'; END IF;
  room_index := (abs(hashtextextended(event.id::text || ':' || customer.id::text,0)::numeric) % cardinality(rooms))::integer;
  RETURN jsonb_build_object('userId',auth.uid(),'customerId',customer.id,'merchantId',event.merchant_id,
    'eventId',event.id,'roomId',rooms[room_index+1],'roomIndex',room_index,'mode',event.mode,
    'leaderboardUsername',btrim(customer.username),'normalizedEmail',normalized_email);
END
$$;
REVOKE ALL ON FUNCTION public.get_quiz_edge_pass_subject_v1(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_quiz_edge_pass_subject_v1(uuid) TO authenticated;

-- Older clients and direct RPC calls cannot create a parallel admission ledger.
CREATE OR REPLACE FUNCTION private.guard_quiz_edge_admission_ledger_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM private.quiz_edge_event_manifests m JOIN public.quiz_events e ON e.id=m.event_id WHERE m.event_id=NEW.event_id AND e.mode='live' AND m.admission_settlement_version='v2_edge_manifest') THEN
    RAISE EXCEPTION 'quiz_edge_check_in_required' USING ERRCODE='QZ062';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION private.guard_quiz_edge_admission_ledger_v1() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER guard_quiz_edge_admission_ledger BEFORE INSERT ON public.quiz_event_admissions
FOR EACH ROW EXECUTE FUNCTION private.guard_quiz_edge_admission_ledger_v1();
