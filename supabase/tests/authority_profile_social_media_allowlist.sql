-- =============================================================================
-- REGRESSION TEST: authority profile keys in merchant social_media RPCs
--   Validates 20261216121500_extend_social_media_allowlist_authority_profiles.sql
-- =============================================================================
BEGIN;

DO $$
DECLARE
  v_uid uuid := 'b4945000-0000-4000-8000-000000000001';
  v_mid uuid := 'b4945000-0000-4000-8000-000000000002';
  v_sid uuid := 'b4945000-0000-4000-8000-000000000003';
  v_result jsonb;
  v_social jsonb;
  v_audit_changes jsonb;
  v_audit_count integer;
BEGIN
  INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
  )
  VALUES (
    v_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
    format('authority-sameas-%s@example.com', txid_current()), 'test',
    now(), now(), now(), '{}'::jsonb, '{}'::jsonb
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO auth.sessions (id, user_id, created_at, updated_at)
  VALUES (v_sid, v_uid, now(), now())
  ON CONFLICT (id) DO NOTHING;

  -- Merchant creation needs an audit actor before the authenticated RPC calls.
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', v_uid::text,
      'role', 'authenticated',
      'session_id', v_sid::text,
      'aal', 'aal1',
      'amr', jsonb_build_array(
        jsonb_build_object('method', 'password', 'timestamp', extract(epoch from now())::bigint)
      )
    )::text,
    true
  );

  INSERT INTO public.merchants (id, user_id, email, business_name, social_media)
  VALUES (
    v_mid,
    v_uid,
    format('authority-sameas-merchant-%s@example.com', txid_current()),
    'Authority SameAs Store',
    jsonb_build_object('instagram', '@ogabassey')
  );

  SET LOCAL ROLE authenticated;

  v_result := public.update_merchant_social_media(
    v_mid,
    jsonb_build_object(
      'github', 'https://github.com/ogabassey',
      'crunchbase', 'https://www.crunchbase.com/organization/ogabassey',
      'wikidata', 'https://www.wikidata.org/wiki/Q123456',
      'wikipedia', 'https://en.wikipedia.org/wiki/Ogabassey'
    ),
    false,
    '{}'::jsonb
  );

  RESET ROLE;

  v_social := v_result -> 'social_media';
  IF v_social IS DISTINCT FROM jsonb_build_object(
    'instagram', '@ogabassey',
    'github', 'https://github.com/ogabassey',
    'crunchbase', 'https://www.crunchbase.com/organization/ogabassey',
    'wikidata', 'https://www.wikidata.org/wiki/Q123456',
    'wikipedia', 'https://en.wikipedia.org/wiki/Ogabassey'
  ) THEN
    RAISE EXCEPTION 'authority keys were not persisted cleanly: %', v_social;
  END IF;

  SELECT changes
    INTO STRICT v_audit_changes
    FROM public.audit_logs
   WHERE merchant_id = v_mid
     AND action = 'merchant_social_media_updated';

  IF v_audit_changes #> '{trace,changed_platforms}' IS DISTINCT FROM
    '["crunchbase","github","wikidata","wikipedia"]'::jsonb THEN
    RAISE EXCEPTION 'audit trace missed authority platforms: %', v_audit_changes;
  END IF;

  -- Unchanged authority payload must be a no-op with no extra audit row
  SET LOCAL ROLE authenticated;
  PERFORM public.update_merchant_social_media(
    v_mid,
    jsonb_build_object('github', 'https://github.com/ogabassey'),
    false,
    '{}'::jsonb
  );
  RESET ROLE;

  SELECT count(*) INTO v_audit_count
    FROM public.audit_logs
   WHERE merchant_id = v_mid
     AND action = 'merchant_social_media_updated';
  IF v_audit_count <> 1 THEN
    RAISE EXCEPTION 'no-op authority save created unexpected audit row count: %', v_audit_count;
  END IF;

  -- Blank key clears just that authority profile
  SET LOCAL ROLE authenticated;
  v_result := public.update_merchant_social_media(
    v_mid,
    jsonb_build_object('wikidata', ''),
    false,
    '{}'::jsonb
  );
  RESET ROLE;

  IF (v_result -> 'social_media') ? 'wikidata'
    OR (v_result -> 'social_media' ->> 'wikipedia') IS DISTINCT FROM 'https://en.wikipedia.org/wiki/Ogabassey' THEN
    RAISE EXCEPTION 'clearing single authority key failed: %', v_result;
  END IF;

  -- Disallowed keys still fail closed
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.update_merchant_social_media(
      v_mid,
      jsonb_build_object('website', 'https://ogabassey.com'),
      false,
      '{}'::jsonb
    );
    RAISE EXCEPTION 'unknown social_media key was accepted';
  EXCEPTION
    WHEN invalid_parameter_value THEN
      NULL;
  END;
  RESET ROLE;

  IF has_function_privilege(
    'authenticated',
    'public.update_merchant_social_media_internal(uuid, jsonb, boolean, jsonb)',
    'EXECUTE'
  ) OR has_function_privilege(
    'anon',
    'public.update_merchant_social_media_internal(uuid, jsonb, boolean, jsonb)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'update_merchant_social_media_internal must stay revoked from anon and authenticated';
  END IF;
END;
$$ LANGUAGE plpgsql;

ROLLBACK;
