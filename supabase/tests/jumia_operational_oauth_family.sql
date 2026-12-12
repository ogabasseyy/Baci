-- Synthetic data only. This contract is rolled back in migration replay.
BEGIN;
DO $$ BEGIN
  ASSERT to_regprocedure('jumia_oauth_private.enroll_family(uuid,uuid,text,bytea,bytea)') IS NOT NULL,
    'missing private operational OAuth family enrollment';
END $$;

DO $test$
DECLARE
  u uuid := gen_random_uuid(); other_u uuid := gen_random_uuid();
  m uuid := gen_random_uuid(); other_m uuid := gen_random_uuid();
  e uuid := gen_random_uuid(); other_e uuid := gen_random_uuid();
  f uuid := gen_random_uuid(); other_f uuid := gen_random_uuid();
  clone_exchange uuid := gen_random_uuid(); old_exchange uuid := gen_random_uuid(); clone_f uuid := gen_random_uuid();
  replay_exchange uuid := gen_random_uuid(); fresh_exchange uuid := gen_random_uuid(); temporary_id uuid := gen_random_uuid();
  i1 uuid := gen_random_uuid(); i2 uuid := gen_random_uuid(); i3 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid();
  binding bytea := sha256('synthetic OAuth client binding'::bytea);
  wrong_binding bytea := sha256('other OAuth client binding'::bytea);
  v1 bytea := sha256('synthetic sealed envelope v1'::bytea);
  v2 bytea := sha256('synthetic sealed envelope v2'::bytea);
  v3 bytea := sha256('synthetic sealed envelope v3'::bytea);
  sampled timestamptz := clock_timestamp();
  cutoff timestamptz := sampled + interval '25 seconds';
  a record; held record; oid_value oid; principal text; original_created_at timestamptz;
  stale_exchange_held boolean; replacement_held boolean; credential_replacement_held boolean;
BEGIN
  FOREACH principal IN ARRAY ARRAY['anon','authenticated','service_role','authenticator',
      'jumia_order_scheduler','jumia_quota_reserver','jumia_credential_loader',
      'jumia_preflight_worker','jumia_preflight_proof_writer','jumia_preflight_credential_reader'] LOOP
    ASSERT NOT has_schema_privilege(principal,'jumia_oauth_private','USAGE');
    FOR oid_value IN SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='jumia_oauth_private' AND c.relkind='r' LOOP
      ASSERT NOT has_table_privilege(principal,oid_value,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES');
      ASSERT NOT has_any_column_privilege(principal,oid_value,'SELECT,INSERT,UPDATE,REFERENCES');
    END LOOP;
    FOR oid_value IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='jumia_oauth_private' LOOP
      ASSERT NOT has_function_privilege(principal,oid_value,'EXECUTE');
    END LOOP;
  END LOOP;
  ASSERT NOT EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='jumia_oauth_private' AND c.relkind='r' AND NOT c.relrowsecurity);
  BEGIN
    SET LOCAL ROLE service_role;
    PERFORM sealed_envelope FROM jumia_oauth_private.family;
    RAISE EXCEPTION 'service_role read the protected envelope';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    SET LOCAL ROLE service_role;
    PERFORM jumia_oauth_private.enroll_family(e,m,'production',binding,v1);
    RAISE EXCEPTION 'service_role could execute owner enrollment';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES
      (u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
        'oauth-family@example.test',now(),now(),'{}','{}'),
      (other_u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
        'oauth-family-other@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES
      (m,u,'oauth-family@example.test','OAuth family','oauth-family-fixture','pro','[]'),
      (other_m,other_u,'oauth-family-other@example.test','Other OAuth family','oauth-family-other-fixture','pro','[]');
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,access_token,refresh_token)
    VALUES (i1,m,'jumia',s1::text,'oauth','NG',true,'oauth','legacy-a','legacy-a'),
      (i2,m,'jumia',s2::text,'oauth','KE',true,'oauth','legacy-b','legacy-b'),
      (i3,other_m,'jumia',s3::text,'oauth','NG',true,'oauth','legacy-a','legacy-a');

  ASSERT jumia_oauth_private.enroll_family(e,m,'production',binding,v1) IS NULL,'no verified exchange';
  ASSERT jumia_oauth_private.read_credential(f,m,'production',binding,i1,s1,1) IS NULL,'no legacy credential fallback';
  ASSERT NOT EXISTS (SELECT FROM jumia_oauth_private.claim_refresh(f,m,'production',binding,i1,s1,1,cutoff)),
    'legacy row could claim refresh';
  INSERT INTO jumia_oauth_private.verified_exchange(
    id,family_id,merchant_id,environment,client_binding,shop_count,sealed_sha256,verified_at,expires_at,token_expires_at
  ) VALUES
    (e,f,m,'production',binding,2,sha256(v1),sampled,cutoff,sampled+interval '1 hour'),
    (other_e,other_f,other_m,'production',binding,1,sha256(v1),sampled,cutoff,sampled+interval '1 hour');
  INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id)
    VALUES (e,i1,s1),(other_e,i3,s3);
  ASSERT jumia_oauth_private.enroll_family(e,m,'production',binding,v1) IS NULL,'incomplete verified shop set';
  INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(e,i3,s3);
  ASSERT jumia_oauth_private.enroll_family(e,m,'production',binding,v1) IS NULL,'cross-tenant member';
  ASSERT NOT EXISTS (SELECT FROM jumia_oauth_private.family WHERE id=f),'partial family committed';
  DELETE FROM jumia_oauth_private.verified_exchange_shop WHERE exchange_id=e AND shop_id=s3;
  INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(e,i2,s2);

  ASSERT jumia_oauth_private.enroll_family(e,other_m,'production',binding,v1) IS NULL,'wrong merchant';
  ASSERT jumia_oauth_private.enroll_family(e,m,'staging',binding,v1) IS NULL,'wrong environment';
  ASSERT jumia_oauth_private.enroll_family(e,m,'production',wrong_binding,v1) IS NULL,'wrong OAuth client';
  ASSERT jumia_oauth_private.enroll_family(e,m,'production',binding,v2) IS NULL,'wrong sealed exchange result';
  BEGIN
    UPDATE public.marketplace_integrations SET shop_id='oauth' WHERE id=i2;
    ASSERT jumia_oauth_private.enroll_family(e,m,'production',binding,v1) IS NULL,'legacy default shop identity';
    UPDATE public.marketplace_integrations SET shop_id=s2::text WHERE id=i2;
    stale_exchange_held:=jumia_oauth_private.enroll_family(e,m,'production',binding,v1) IS NULL;
    RAISE SQLSTATE 'P9001';
  EXCEPTION WHEN SQLSTATE 'P9001' THEN NULL; END;
  ASSERT jumia_oauth_private.enroll_family(e,m,'production',binding,v1)=f,'exact exchange did not enroll family';
  ASSERT jumia_oauth_private.enroll_family(e,m,'production',binding,v1) IS NULL,'one exchange was reusable';
  INSERT INTO jumia_oauth_private.verified_exchange(
    id,family_id,merchant_id,environment,client_binding,shop_count,sealed_sha256,verified_at,expires_at,token_expires_at
  ) VALUES
    (clone_exchange,clone_f,m,'staging',binding,1,sha256(v1),sampled,cutoff,sampled+interval '1 hour'),
    (old_exchange,gen_random_uuid(),other_m,'staging',binding,1,sha256(v1),
      sampled-interval '30 seconds',sampled-interval '1 second',sampled+interval '1 hour');
  INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id)
    VALUES (clone_exchange,i1,s1),(old_exchange,i3,s3);
  ASSERT jumia_oauth_private.enroll_family(clone_exchange,m,'staging',binding,v1) IS NULL,
    'same legacy integration was admitted in a second environment';
  ASSERT NOT EXISTS (SELECT FROM jumia_oauth_private.family WHERE exchange_id=clone_exchange),
    'failed membership write left a family behind';
  ASSERT jumia_oauth_private.enroll_family(old_exchange,other_m,'staging',binding,v1) IS NULL,
    'expired exchange evidence was allowed';
  ASSERT jumia_oauth_private.enroll_family(other_e,other_m,'production',binding,v1)=other_f,
    'envelope/token equality is not OAuth family identity';
  ASSERT jumia_oauth_private.read_credential(f,m,'production',binding,i1,s1,1)=v1;
  ASSERT jumia_oauth_private.read_credential(f,m,'production',binding,i2,s2,1)=v1;
  ASSERT jumia_oauth_private.read_credential(f,m,'production',binding,i2,s1,1) IS NULL,'crossed integration/shop';
  ASSERT jumia_oauth_private.read_credential(f,other_m,'production',binding,i3,s3,1) IS NULL,'crossed family/merchant';
  ASSERT jumia_oauth_private.read_credential(f,m,'staging',binding,i1,s1,1) IS NULL,'staging must not read production';
  ASSERT jumia_oauth_private.read_credential(f,m,'production',wrong_binding,i1,s1,1) IS NULL,'wrong client read';
  ASSERT jumia_oauth_private.read_credential(f,m,'production',binding,i1,s1,2) IS NULL,'stale generation read';
  BEGIN
    UPDATE public.marketplace_integrations SET is_active=false WHERE id=i2;
    ASSERT jumia_oauth_private.read_credential(f,m,'production',binding,i2,s2,1) IS NULL,'inactive member read';
    ASSERT NOT EXISTS (SELECT FROM jumia_oauth_private.claim_refresh(f,m,'production',binding,i2,s2,1,cutoff)),
      'inactive member claimed';
    RAISE SQLSTATE 'P9001';
  EXCEPTION WHEN SQLSTATE 'P9001' THEN NULL; END;

  ASSERT NOT EXISTS (SELECT FROM jumia_oauth_private.claim_refresh(f,m,'production',binding,i1,s1,2,cutoff)),
    'wrong generation claimed';
  ASSERT NOT EXISTS (SELECT FROM jumia_oauth_private.claim_refresh(f,m,'production',binding,i1,s1,1,sampled)),
    'expired deadline claimed';
  SELECT * INTO STRICT a FROM jumia_oauth_private.claim_refresh(f,m,'production',binding,i1,s1,1,cutoff);
  ASSERT a.claim_id IS NOT NULL AND a.sealed_envelope=v1 AND a.claim_until=cutoff,'wrong claim or envelope';
  ASSERT NOT EXISTS (SELECT FROM jumia_oauth_private.claim_refresh(f,m,'production',binding,i1,s1,1,cutoff)),
    'lost-ack replay reclaimed';
  ASSERT NOT EXISTS (SELECT FROM jumia_oauth_private.claim_refresh(f,m,'production',binding,i2,s2,1,cutoff)),
    'sibling shop reclaimed same family revision';
  ASSERT jumia_oauth_private.read_credential(f,m,'production',binding,i2,s2,1) IS NULL,'unknown is a family-wide read hold';
  ASSERT jumia_oauth_private.confirm_refresh(f,m,'production',binding,i1,s1,1,a.claim_id,v2) IS NULL,
    'missing trusted provider confirmation';
  INSERT INTO jumia_oauth_private.verified_refresh(claim_id,sealed_sha256,verified_at,token_expires_at)
    VALUES(a.claim_id,sha256(v2),clock_timestamp(),sampled+interval '2 hours');
  ASSERT jumia_oauth_private.confirm_refresh(f,m,'production',binding,i1,s1,1,a.claim_id,v3) IS NULL,
    'different response substituted';
  ASSERT jumia_oauth_private.confirm_refresh(f,m,'production',binding,i2,s2,1,a.claim_id,v2) IS NULL,
    'different origin membership completed claim';
  ASSERT jumia_oauth_private.confirm_refresh(f,other_m,'production',binding,i3,s3,1,a.claim_id,v2) IS NULL,
    'different tenant completed claim';
  ASSERT jumia_oauth_private.confirm_refresh(other_f,other_m,'production',binding,i3,s3,1,a.claim_id,v2) IS NULL,
    'different family completed claim';
  ASSERT jumia_oauth_private.confirm_refresh(f,m,'staging',binding,i1,s1,1,a.claim_id,v2) IS NULL,'wrong environment';
  ASSERT jumia_oauth_private.confirm_refresh(f,m,'production',wrong_binding,i1,s1,1,a.claim_id,v2) IS NULL,'wrong client';
  ASSERT jumia_oauth_private.confirm_refresh(f,m,'production',binding,i1,s1,2,a.claim_id,v2) IS NULL,'wrong revision';
  ASSERT jumia_oauth_private.confirm_refresh(f,m,'production',binding,i1,s1,1,gen_random_uuid(),v2) IS NULL,'wrong claim';
  ASSERT jumia_oauth_private.confirm_refresh(f,m,'production',binding,i1,s1,1,a.claim_id,v2)=2,'CAS did not advance';
  ASSERT jumia_oauth_private.read_credential(f,m,'production',binding,i1,s1,2)=v2;
  ASSERT jumia_oauth_private.read_credential(f,m,'production',binding,i2,s2,2)=v2;
  ASSERT jumia_oauth_private.read_credential(f,m,'production',binding,i1,s1,1) IS NULL,'old revision retained';
  ASSERT jumia_oauth_private.confirm_refresh(f,m,'production',binding,i1,s1,1,a.claim_id,v2) IS NULL,'result replay advanced';
  ASSERT jumia_oauth_private.read_credential(other_f,other_m,'production',binding,i3,s3,1)=v1,'unrelated family rotated';

  -- Seed a durably unknown attempt from a dead process without depending on
  -- a timing sleep or mocking the SQL operations under test.
  INSERT INTO jumia_oauth_private.refresh_attempt(
    family_id,revision,claim_id,integration_id,claimed_at,claim_until
  ) VALUES(other_f,1,gen_random_uuid(),i3,sampled-interval '2 seconds',sampled-interval '1 second')
    RETURNING claim_id INTO held;
  UPDATE jumia_oauth_private.family SET pending_claim_id=held.claim_id WHERE id=other_f;
  INSERT INTO jumia_oauth_private.verified_refresh(claim_id,sealed_sha256,verified_at,token_expires_at)
    VALUES(held.claim_id,sha256(v2),sampled-interval '1500 milliseconds',sampled+interval '1 hour');
  ASSERT jumia_oauth_private.confirm_refresh(other_f,other_m,'production',binding,i3,s3,1,held.claim_id,v2) IS NULL,
    'expired result released unknown';
  ASSERT NOT EXISTS (SELECT FROM jumia_oauth_private.claim_refresh(other_f,other_m,'production',binding,i3,s3,1,cutoff)),
    'timeout silently released unknown';
  ASSERT jumia_oauth_private.read_credential(other_f,other_m,'production',binding,i3,s3,1) IS NULL;
  ASSERT (SELECT count(*)=2 AND bool_and(confirmed_at IS NULL) FILTER (WHERE family_id=other_f)
    FROM jumia_oauth_private.refresh_attempt),'attempt history was lost';
  BEGIN
    DELETE FROM jumia_oauth_private.verified_exchange WHERE id=other_e;
    RAISE EXCEPTION 'receipt cleanup erased an enrolled OAuth family and its unknown hold';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  ASSERT (SELECT count(*)=3 FROM public.marketplace_integrations
    WHERE id IN(i1,i2,i3) AND access_token=refresh_token AND access_token IN('legacy-a','legacy-b')),
    'owner OAuth persistence touched legacy credentials';

  -- Legacy bookkeeping remains writable without changing the OAuth context.
  UPDATE public.marketplace_integrations SET last_sync_at=clock_timestamp(),sync_error=NULL WHERE id=i2;
  ASSERT jumia_oauth_private.read_credential(f,m,'production',binding,i2,s2,2)=v2,'bookkeeping revoked OAuth scope';
  BEGIN
    SET LOCAL ROLE service_role;
    UPDATE public.marketplace_integrations SET id=temporary_id WHERE id=i2;
    UPDATE public.marketplace_integrations SET id=i2 WHERE id=temporary_id;
    RESET ROLE;
    ASSERT jumia_oauth_private.read_credential(f,m,'production',binding,i2,s2,2) IS NULL,'restoring integration ID revived scope';
    RAISE SQLSTATE 'P9001';
  EXCEPTION WHEN SQLSTATE 'P9001' THEN NULL; END;

  -- An in-place credential change/restore can rotate the shared provider
  -- authorization even when its current fields look identical to the old row.
  BEGIN
    SET LOCAL ROLE service_role;
    UPDATE public.marketplace_integrations SET access_token='legacy-update',refresh_token='legacy-update',
      token_expires_at=clock_timestamp()+interval '1 hour' WHERE id=i2;
    ASSERT FOUND,'legacy writer could no longer update the integration';
    UPDATE public.marketplace_integrations SET access_token='legacy-b',refresh_token='legacy-b',token_expires_at=NULL WHERE id=i2;
    RESET ROLE;
    credential_replacement_held:=jumia_oauth_private.read_credential(f,m,'production',binding,i1,s1,2) IS NULL
      AND jumia_oauth_private.read_credential(f,m,'production',binding,i2,s2,2) IS NULL;
    RAISE SQLSTATE 'P9001';
  EXCEPTION WHEN SQLSTATE 'P9001' THEN NULL; END;

  -- Replacing an integration with the same ID AND timestamp cannot inherit
  -- the verified receipt or confirm a previously issued provider refresh.
  SELECT created_at INTO original_created_at FROM public.marketplace_integrations WHERE id=i2;
  SELECT * INTO STRICT a FROM jumia_oauth_private.claim_refresh(
    f,m,'production',binding,i2,s2,2,clock_timestamp()+interval '15 seconds');
  INSERT INTO jumia_oauth_private.verified_refresh(claim_id,sealed_sha256,verified_at,token_expires_at)
    VALUES(a.claim_id,sha256(v3),clock_timestamp(),sampled+interval '2 hours');
  SET LOCAL ROLE service_role;
  DELETE FROM public.marketplace_integrations WHERE id=i2;
  ASSERT FOUND,'legacy writer could no longer delete the integration';
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,created_at)
    VALUES(i2,m,'jumia',s2::text,'oauth','KE',true,'oauth',original_created_at);
  RESET ROLE;
  replacement_held:=jumia_oauth_private.confirm_refresh(f,m,'production',binding,i2,s2,2,a.claim_id,v3) IS NULL;
  ASSERT stale_exchange_held AND credential_replacement_held AND replacement_held, format(
    'stale exchange held=%s, legacy credential replacement held=%s, matching-timestamp replacement held=%s',
    stale_exchange_held,credential_replacement_held,replacement_held);
  ASSERT (SELECT pending_claim_id=a.claim_id AND revision=2 FROM jumia_oauth_private.family WHERE id=f),
    'replacement released the pending claim';

  -- Merchant erasure must scrub credentials and tenant-bound evidence, but
  -- cannot recycle the original canonical family with an unknown attempt.
  PERFORM set_config('app.audit_actor_user_id',other_u::text,true);
  DELETE FROM public.merchants WHERE id=other_m;
  ASSERT FOUND AND NOT EXISTS (SELECT FROM public.marketplace_integrations WHERE id=i3);
  ASSERT NOT EXISTS (SELECT FROM jumia_oauth_private.family WHERE id=other_f)
    AND NOT EXISTS (SELECT FROM jumia_oauth_private.membership WHERE family_id=other_f)
    AND NOT EXISTS (SELECT FROM jumia_oauth_private.verified_exchange WHERE merchant_id=other_m)
    AND NOT EXISTS (SELECT FROM jumia_oauth_private.verified_exchange_shop WHERE integration_id=i3)
    AND NOT EXISTS (SELECT FROM jumia_oauth_private.refresh_attempt WHERE family_id=other_f)
    AND NOT EXISTS (SELECT FROM jumia_oauth_private.verified_refresh WHERE claim_id=held.claim_id),
    'merchant deletion retained sensitive credential evidence';
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(other_m,other_u,'oauth-family-other@example.test','Other OAuth family','oauth-family-other-fixture','pro','[]');
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,connection_method)
    VALUES(i3,other_m,'jumia',s3::text,'oauth','NG',true,'oauth');
  sampled:=clock_timestamp();
  INSERT INTO jumia_oauth_private.verified_exchange(
    id,family_id,merchant_id,environment,client_binding,shop_count,sealed_sha256,verified_at,expires_at,token_expires_at
  ) VALUES
    (replay_exchange,other_f,other_m,'production',binding,1,sha256(v3),sampled,sampled+interval '25 seconds',sampled+interval '1 hour'),
    (fresh_exchange,clone_f,other_m,'production',binding,1,sha256(v3),sampled,sampled+interval '25 seconds',sampled+interval '1 hour');
  INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id)
    VALUES(replay_exchange,i3,s3),(fresh_exchange,i3,s3);
  ASSERT jumia_oauth_private.enroll_family(replay_exchange,other_m,'production',binding,v3) IS NULL,
    'merchant deletion erased the canonical-family replay fence';
  ASSERT jumia_oauth_private.enroll_family(fresh_exchange,other_m,'production',binding,v3)=clone_f,
    'failed initial enrollment burned a genuinely fresh canonical family';
  ASSERT (SELECT array_agg(attname::text ORDER BY attnum)=ARRAY['id']
    FROM pg_attribute WHERE attrelid='jumia_oauth_private.family_fence'::regclass AND attnum>0 AND NOT attisdropped),
    'permanent fence kept more than the opaque ID';
  ASSERT NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='jumia_oauth_private.family_fence'::regclass AND contype='f');
  ASSERT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='jumia_oauth_private.family_fence'::regclass
    AND tgname='jumia_oauth_guard_family_fence' AND tgfoid='jumia_oauth_private.guard_family_fence()'::regprocedure
    AND tgenabled='O' AND NOT tgisinternal AND tgtype=58), 'missing enabled BEFORE UPDATE/DELETE/TRUNCATE statement guard';
  BEGIN
    UPDATE jumia_oauth_private.family_fence SET id=temporary_id WHERE id=other_f;
    RAISE EXCEPTION 'ordinary owner updates could rewrite the permanent fence';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    DELETE FROM jumia_oauth_private.family_fence WHERE id=other_f;
    RAISE EXCEPTION 'ordinary owner DML could erase the permanent fence';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    TRUNCATE jumia_oauth_private.family_fence;
    RAISE EXCEPTION 'ordinary owner truncation could erase the permanent fence';
  EXCEPTION WHEN check_violation THEN NULL;
    WHEN feature_not_supported THEN
      -- RESTRICT checks the durable lease FK before firing the trigger.
      ASSERT (SELECT count(*)=1 AND bool_and(c.conrelid=to_regclass('jumia_order_private.lease')
        AND c.conname='lease_oauth_family_id_fkey' AND c.convalidated AND src.attname='oauth_family_id' AND dst.attname='id')
        FROM pg_constraint c LEFT JOIN pg_attribute src ON src.attrelid=c.conrelid AND c.conkey=ARRAY[src.attnum]
        LEFT JOIN pg_attribute dst ON dst.attrelid=c.confrelid AND c.confkey=ARRAY[dst.attnum]
        WHERE c.contype='f' AND c.confrelid='jumia_oauth_private.family_fence'::regclass), 'unexpected TRUNCATE blocker';
  END;
END $test$;
ROLLBACK;
