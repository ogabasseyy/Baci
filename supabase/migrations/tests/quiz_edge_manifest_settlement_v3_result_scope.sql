CREATE FUNCTION pg_temp.assert_archive_attempt_result_scope(
  p_attempt_id uuid, p_event_id uuid, p_viewer uuid, p_expected jsonb
)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_sub text := current_setting('request.jwt.claim.sub');
  v_claims text := current_setting('request.jwt.claims');
  v_missing jsonb := jsonb_build_object(
    'attemptId', p_attempt_id, 'availability', 'unavailable', 'reason', 'not_found'
  );
  v_rpc text := 'public.get_quiz_attempt_result_v2(uuid,uuid)';
BEGIN
  IF has_function_privilege('anon', v_rpc, 'EXECUTE')
    OR NOT has_function_privilege('authenticated', v_rpc, 'EXECUTE') THEN
    RAISE EXCEPTION 'event-scoped result RPC has unexpected buyer privileges';
  END IF;

  IF public.get_quiz_attempt_result_v2(p_attempt_id, p_event_id) IS DISTINCT FROM p_expected
    OR public.get_quiz_attempt_result_v2(p_attempt_id, gen_random_uuid()) IS DISTINCT FROM v_missing THEN
    RAISE EXCEPTION 'owned canonical result did not honor its explicit event scope';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', p_viewer::text, true);
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', p_viewer, 'role', 'authenticated')::text, true);
  IF public.get_quiz_attempt_result_v2(p_attempt_id, p_event_id) IS DISTINCT FROM v_missing THEN
    RAISE EXCEPTION 'event scope exposed another player''s result';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', v_sub, true);
  PERFORM set_config('request.jwt.claims', v_claims, true);
END;
$$;
