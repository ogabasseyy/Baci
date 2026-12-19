-- Disposable rollback-only fixtures. No production proof writer exists.
BEGIN;
DO $$ BEGIN
  ASSERT to_regprocedure('public.claim_jumia_export_preflight(text)') IS NOT NULL,'missing scheduler claim';
END $$;
DO $test$
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
  g uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
  b uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); prefix uuid:=gen_random_uuid(); principal text;
  claim jsonb; old_claim jsonb; absent jsonb:='{"kind":"absent"}'; issued bigint;
BEGIN
  FOREACH principal IN ARRAY ARRAY['anon','authenticated','service_role','authenticator',
      'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker'] LOOP
    ASSERT NOT has_table_privilege(principal,'jumia_pf.reservation','SELECT,INSERT,UPDATE,DELETE');
    ASSERT NOT has_table_privilege(principal,'jumia_pf.destination','SELECT,INSERT,UPDATE,DELETE');
    ASSERT NOT has_function_privilege(principal,'jumia_pf.lock_scope(uuid,text,boolean)','EXECUTE');
    ASSERT has_function_privilege(principal,'public.claim_jumia_export_preflight(text)','EXECUTE')
      =(principal='jumia_preflight_worker');
    ASSERT has_function_privilege(principal,'public.finish_jumia_export_preflight(jsonb,jsonb)','EXECUTE')
      =(principal='jumia_preflight_worker');
  END LOOP;
  ASSERT pg_has_role('authenticator','jumia_preflight_worker','SET')
    AND NOT pg_has_role('authenticator','jumia_preflight_worker','USAGE');
  ASSERT NOT has_any_column_privilege('jumia_preflight_worker','public.jumia_product_export_batch_items','SELECT,UPDATE');
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
      'scheduler@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,'scheduler@example.test','Scheduler','scheduler-test','pro','[]');
  INSERT INTO public.categories(id,merchant_id,name,slug,is_active) VALUES(c,m,'Gaming','gaming',true);
  INSERT INTO public.products(id,merchant_id,name,description,price,status,sku,stock,stock_quantity,
    manage_stock,has_variants,category,category_id,images)
    VALUES(p,m,'Controller','Controller',12000,'active','SKU',5,5,true,false,'Gaming',c,'[]');
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at)
    VALUES(a,m,repeat('a',64),repeat('x',64),now()+interval '1 hour');
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,jumia_authorization_id)
    VALUES(g,m,'jumia','test-shop','test-business','NG',true,'self_authorization',a);
  INSERT INTO public.jumia_product_export_batches(id,merchant_id,integration_id,jumia_shop_id,business_client_code,
    country_code,selection_id,source_category_id,idempotency_key,request_contract,request_fingerprint,total_items)
    SELECT id,m,g,'test-shop','test-business','NG',gen_random_uuid(),c,id::text,'{}',repeat('a',64),
      CASE WHEN id=other THEN 2 ELSE 1 END
    FROM unnest(ARRAY[b,other]) id;
  INSERT INTO public.jumia_product_export_batch_items(batch_id,merchant_id,source_product_id,product_id,
    source_version,parent_sku,seller_sku,jumia_category_code,mapping_intent)
    SELECT id,m,p,p,private.jumia_product_export_source_version_v1(m,p),'SKU','SKU','1900','{}'
    FROM unnest(ARRAY[b,other]) id;
  INSERT INTO public.products(id,merchant_id,name,description,price,status,sku,stock,stock_quantity,
    manage_stock,has_variants,category,category_id,images)
    VALUES(prefix,m,'Adapter','Adapter',12000,'active','AAA',5,5,true,false,'Gaming',c,'[]');
  INSERT INTO public.jumia_product_export_batch_items(batch_id,merchant_id,source_product_id,product_id,
    source_version,parent_sku,seller_sku,jumia_category_code,mapping_intent)
    VALUES(other,m,prefix,prefix,private.jumia_product_export_source_version_v1(m,prefix),'AAA','AAA','1900','{}');
    -- Simulate the protected handoff for this direct SQL fixture only.
    INSERT INTO private.jumia_verified_batch_handoffs_v1(batch_id,shop_id,confirmation)
      SELECT x.id,x.jumia_shop_id,jumia_pf.expected_handoff(x.id)
      FROM public.jumia_product_export_batches x WHERE x.id IN (b,other);
  SET LOCAL app.audit_actor_user_id TO DEFAULT;
  SET LOCAL ROLE jumia_preflight_worker;
  ASSERT public.claim_jumia_export_preflight('production') IS NULL;
  issued:=floor(extract(epoch FROM clock_timestamp()));
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','jumia_preflight_worker',
    'jumia_preflight_context','server-duplicate-preflight','jti',gen_random_uuid(),
    'iat',issued,'exp',issued+15)::text,true);
  ASSERT public.claim_jumia_export_preflight('production') IS NULL,'no fabricated proof';
  RESET ROLE;
  INSERT INTO jumia_pf.destination(batch_id,environment,authorization_id) VALUES(b,'production',a);
  SET LOCAL ROLE jumia_preflight_worker;
  BEGIN
    PERFORM set_config('request.jwt.claims',jsonb_set(current_setting('request.jwt.claims')::jsonb,
      '{jumia_preflight_context}','"wrong"')::text,true);
    ASSERT public.claim_jumia_export_preflight('production') IS NULL;
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  ASSERT public.claim_jumia_export_preflight('staging') IS NULL;
  claim:=public.claim_jumia_export_preflight('production');
  ASSERT claim IS NOT NULL AND claim#>>'{checkpoint,successfulPages}'='0','first page';
  ASSERT public.claim_jumia_export_preflight('production') IS NULL;
  ASSERT NOT public.finish_jumia_export_preflight(claim||jsonb_build_object('claimToken',gen_random_uuid()),absent);
  ASSERT NOT public.finish_jumia_export_preflight(claim||'{"environment":"staging"}',absent);
  ASSERT NOT public.finish_jumia_export_preflight(claim,'{"kind":"continue","nextCursor":" "}');
  ASSERT NOT public.finish_jumia_export_preflight(claim,jsonb_build_object('kind','continue','nextCursor',repeat('é',1025)));
  ASSERT public.finish_jumia_export_preflight(claim,'{"kind":"continue","nextCursor":" A "}');
  ASSERT NOT public.finish_jumia_export_preflight(claim,absent);
  old_claim:=claim;
  claim:=public.claim_jumia_export_preflight('production');
  ASSERT claim#>>'{checkpoint,expectedCursor}'=' A ';
  ASSERT NOT public.finish_jumia_export_preflight(claim,'{"kind":"continue","nextCursor":" A "}');
  DECLARE
    retry_claim jsonb;
    spent_claim jsonb:=claim;
    retry_transition CONSTANT jsonb:='{"kind":"retry","delaySeconds":60}';
  BEGIN
    ASSERT public.finish_jumia_export_preflight(claim,'{"kind":"defer","delaySeconds":60}');
    ASSERT NOT public.finish_jumia_export_preflight(claim,retry_transition),'deferred claim replay';
    ASSERT public.claim_jumia_export_preflight('production') IS NULL;
    RESET ROLE;
    ASSERT (SELECT tokens=ARRAY[' A '] AND failures=0 FROM jumia_pf.reservation WHERE batch_id=b),
      'defer must preserve the cursor and not charge a failure';

    FOR attempt IN 1..5 LOOP
      -- Advance only the fixture's due time; claim and finish still use the real clock and lease.
      UPDATE jumia_pf.reservation SET due=clock_timestamp()-interval '1 second' WHERE batch_id=b;
      SET LOCAL ROLE jumia_preflight_worker;
      retry_claim:=public.claim_jumia_export_preflight('production');
      ASSERT retry_claim IS NOT NULL AND retry_claim->>'itemId'=claim->>'itemId'
        AND retry_claim->>'claimToken'<>spent_claim->>'claimToken'
        AND retry_claim->'checkpoint'=claim->'checkpoint',
        format('retry %s must acquire a fresh lease with the unchanged checkpoint',attempt);
      ASSERT NOT public.finish_jumia_export_preflight(spent_claim,retry_transition),'stale claim replay';
      ASSERT public.finish_jumia_export_preflight(retry_claim,retry_transition),
        format('retry %s must finish with its exact claim',attempt);
      ASSERT NOT public.finish_jumia_export_preflight(retry_claim,retry_transition),'spent retry claim replay';
      ASSERT public.claim_jumia_export_preflight('production') IS NULL,'retry cannot be reclaimed immediately';
      RESET ROLE;

      ASSERT (SELECT failures=attempt AND tokens=ARRAY[' A '] FROM jumia_pf.reservation WHERE batch_id=b),
        format('retry %s must charge exactly once and preserve the cursor',attempt);
      IF attempt<5 THEN
        ASSERT (SELECT duplicate_check_status='queued' FROM public.jumia_product_export_batch_items WHERE batch_id=b)
          AND (SELECT status='preflight' FROM public.jumia_product_export_batches WHERE id=b)
          AND (SELECT completed IS NULL FROM jumia_pf.reservation WHERE batch_id=b),
          format('retry %s must remain pending',attempt);
      ELSE
        ASSERT (SELECT duplicate_check_status='failed' FROM public.jumia_product_export_batch_items WHERE batch_id=b)
          AND (SELECT status='preflight_blocked' FROM public.jumia_product_export_batches WHERE id=b)
          AND (SELECT completed IS NOT NULL FROM jumia_pf.reservation WHERE batch_id=b),
          'fifth retry must fail and block the batch';
      END IF;
      spent_claim:=retry_claim;
    END LOOP;

    UPDATE jumia_pf.reservation SET due=clock_timestamp()-interval '1 second' WHERE batch_id=b;
    SET LOCAL ROLE jumia_preflight_worker;
    ASSERT public.claim_jumia_export_preflight('production') IS NULL,'failed item stays unclaimable after due time';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  ASSERT public.finish_jumia_export_preflight(claim,'{"kind":"reset"}');
  claim:=public.claim_jumia_export_preflight('production');
  ASSERT claim#>>'{checkpoint,scope,bindingId}'<>old_claim#>>'{checkpoint,scope,bindingId}';
  RESET ROLE;
  UPDATE public.jumia_product_export_batch_items SET preflight_claim_deadline=now()-interval '1 second' WHERE batch_id=b;
  old_claim:=jumia_pf.snapshot((claim->>'itemId')::uuid);
  SET LOCAL ROLE jumia_preflight_worker;
  ASSERT NOT public.finish_jumia_export_preflight(old_claim,absent),'expired exact lease';
  RESET ROLE;
  INSERT INTO jumia_pf.destination(batch_id,environment,authorization_id) VALUES(other,'production',a);
  SET LOCAL ROLE jumia_preflight_worker;
  old_claim:=claim;
  claim:=public.claim_jumia_export_preflight('production');
  ASSERT claim->>'claimToken'<>old_claim->>'claimToken';
  ASSERT NOT public.finish_jumia_export_preflight(old_claim,absent);
  ASSERT public.claim_jumia_export_preflight('production') IS NULL;
  RESET ROLE;
  ASSERT (SELECT status='preflight_blocked' FROM public.jumia_product_export_batches WHERE id=other);
  ASSERT NOT EXISTS (SELECT FROM jumia_pf.reservation WHERE batch_id=other);
  BEGIN
    DELETE FROM jumia_pf.reservation WHERE batch_id=b;
    SET LOCAL ROLE jumia_preflight_worker;
    ASSERT NOT public.finish_jumia_export_preflight(claim,absent);
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  BEGIN
    SET LOCAL ROLE jumia_preflight_worker;
    ASSERT public.finish_jumia_export_preflight(claim,'{"kind":"collision"}');
    RESET ROLE;
    ASSERT (SELECT status='preflight_blocked' FROM public.jumia_product_export_batches WHERE id=b);
    ASSERT EXISTS (SELECT FROM jumia_pf.reservation WHERE batch_id=b);
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  BEGIN
    UPDATE public.products SET sku='sku' WHERE id=p;
    SET LOCAL ROLE jumia_preflight_worker;
    ASSERT NOT public.finish_jumia_export_preflight(claim,absent);
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  BEGIN
    PERFORM set_config('app.audit_actor_user_id',u::text,true);
    UPDATE public.merchants SET plan_tier='free' WHERE id=m;
    SET LOCAL app.audit_actor_user_id TO DEFAULT;
    SET LOCAL ROLE jumia_preflight_worker;
    ASSERT NOT public.finish_jumia_export_preflight(claim,absent);
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  BEGIN
    UPDATE public.jumia_authorizations SET token_expires_at=now() WHERE id=a;
    SET LOCAL ROLE jumia_preflight_worker;
    ASSERT NOT public.finish_jumia_export_preflight(claim,absent);
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  BEGIN
    SET LOCAL ROLE jumia_preflight_worker;
    ASSERT public.finish_jumia_export_preflight(claim,absent);
    RESET ROLE;
    ASSERT (SELECT status='preflight' FROM public.jumia_product_export_batches WHERE id=b);
    ASSERT (SELECT duplicate_check_status='not_found' FROM public.jumia_product_export_batch_items WHERE batch_id=b);
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  BEGIN
    INSERT INTO public.jumia_product_export_batch_feeds(id,batch_id,merchant_id,business_client_code,
      jumia_category_code,chunk_index,status,first_submission_attempt_at)
      VALUES(gen_random_uuid(),b,m,'test-business','1900',0,'submission_unknown',now());
    UPDATE public.jumia_product_export_batch_items SET batch_feed_id=(
      SELECT id FROM public.jumia_product_export_batch_feeds WHERE batch_id=b)
      WHERE batch_id=b;
    UPDATE public.marketplace_integrations SET is_active=false WHERE id=g;
    ASSERT EXISTS (SELECT FROM jumia_pf.reservation WHERE batch_id=b),'unknown receipt stays protected';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  UPDATE public.marketplace_integrations SET is_active=false WHERE id=g;
  ASSERT NOT EXISTS (SELECT FROM jumia_pf.reservation WHERE batch_id=b);
  SET LOCAL ROLE jumia_preflight_worker;
  ASSERT NOT public.finish_jumia_export_preflight(claim,absent);
  RESET ROLE;
END $test$;
SELECT '1..1';
SELECT 'ok 1 - scheduler authority, atomic ownership, checkpoint fences, retry cap and cancellation';
ROLLBACK;
