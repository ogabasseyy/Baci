CREATE FUNCTION pg_temp.assert_archive_leaderboard_scope(
  e uuid, m uuid, viewer uuid, viewer_customer uuid
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE response jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', viewer::text, true);
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub',viewer,'role','authenticated')::text,true);
  response := public.get_quiz_leaderboard_public_v2(e);
  IF response->'manifest_reader' IS DISTINCT FROM jsonb_build_object(
    'merchantId',m,'customerId',viewer_customer
  ) OR response->'entries' IS DISTINCT FROM '[]'::jsonb
    THEN RAISE EXCEPTION 'nonparticipant did not receive scoped manifest leaderboard routing'; END IF;

  PERFORM set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub',current_setting('request.jwt.claim.sub'),'role','authenticated')::text,true);
  BEGIN
    PERFORM public.get_quiz_leaderboard_public_v2(e);
    RAISE EXCEPTION 'outsider received manifest leaderboard routing';
  EXCEPTION WHEN SQLSTATE 'QZ031' THEN NULL;
  END;
END;
$$;
