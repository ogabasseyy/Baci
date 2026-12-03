-- Synthetic owner-only issuance receipts. No provider, exposed RPC or fixture residue.
BEGIN;
SET LOCAL timezone='Pacific/Kiritimati';
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL request.method='POST';

CREATE FUNCTION pg_temp.selection_observation(p_scope jsonb,p_ttl integer DEFAULT 10000) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE permit jsonb:=jumia_operational_private.open_observation(p_scope);
  n bigint:=jumia_operational_private.now_ms(); id uuid:=(permit->>'leaseId')::uuid;
BEGIN
  ASSERT id IS NOT NULL,'fixture could not open an exact observation';
  ASSERT jumia_operational_private.record_observation(jsonb_build_object(
    'leaseId',id,'scope',p_scope,'shopId',p_scope->'shopId','orderCountries','["NG"]'::jsonb,
    'stockMarketplace',NULL,'observedAt',n,'expiresAt',least((permit->>'expiresAt')::bigint,n+p_ttl))),
    'fixture could not seal an exact observation';
  RETURN id;
END $$;

-- Produce a structurally valid work_window row that cannot be serialized as
-- its acquired lease's traversal. 189000 itself does not inspect this bound.
CREATE FUNCTION pg_temp.corrupt_selection_lower() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.test_corrupt_selection',true)='on' THEN
    NEW.lower_cursor:=NEW.lower_cursor+interval '2 hours';
  ELSIF current_setting('app.test_corrupt_selection',true)='nudge' THEN
    NEW.lower_cursor:=NEW.lower_cursor-interval '1 second';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER z_test_corrupt_selection_lower BEFORE INSERT OR UPDATE ON jumia_order_private.work_window
  FOR EACH ROW EXECUTE FUNCTION pg_temp.corrupt_selection_lower();
CREATE FUNCTION pg_temp.corrupt_selection_upper() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.test_corrupt_selection',true)='upper' THEN
    NEW.upper_cursor:=NEW.upper_cursor+interval '1 second';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER z_test_corrupt_selection_upper BEFORE INSERT ON jumia_order_private.lease
  FOR EACH ROW EXECUTE FUNCTION pg_temp.corrupt_selection_upper();

DO $test$
<<fixture>>
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
  i uuid:=gen_random_uuid(); shop uuid:=gen_random_uuid(); i_stale uuid:=gen_random_uuid(); stale_shop uuid:=gen_random_uuid();
  floor_at timestamptz:='2004-05-06T07:08:09Z'; upper_at timestamptz:='2004-05-06T08:09:10Z';
  stale_at timestamptz:='2003-01-02T03:04:05Z'; scope jsonb; stale_scope jsonb;
  proof uuid; next_proof uuid; wrong_host uuid; expired uuid; malformed uuid; permit jsonb; n bigint;
  first jsonb; renewed jsonb; stale jsonb; row_projection jsonb;
  target_window uuid; old_lease uuid; new_lease uuid; prior_state text; role_name text; proc oid;
BEGIN
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,u||'@example.test','Native selection fixture',u::text,'pro','[]');
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(a,m,repeat('e',64),repeat('s',64),clock_timestamp()+interval '1 hour',3);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
    connection_method,jumia_authorization_id,last_sync_at,sync_error,sync_config)
  VALUES(i,m,'jumia',shop::text,'market-ng','NG',true,'self_authorization',a,NULL,'legacy error',
    '{"orders":true,"stock":false,"jumia_full_failure":{"synthetic":true},"extra":[1,2]}'),
    (i_stale,m,'jumia',stale_shop::text,'market-ng','NG',true,'self_authorization',a,stale_at,NULL,'{}');
  scope:=jsonb_build_object('merchantId',m,'integrationId',i,'shopId',shop,'environment','staging',
    'connectionType','self_authorization','authorizationId',a,'grantRevision','3','countryCode','NG','marketplaceKey','market-ng');
  stale_scope:=scope||jsonb_build_object('integrationId',i_stale,'shopId',stale_shop);
  ASSERT jumia_order_private.enroll_native_order_checkpoint(scope,pg_temp.selection_observation(scope),floor_at);
  ASSERT jumia_order_private.enroll_native_order_checkpoint(stale_scope,pg_temp.selection_observation(stale_scope),floor_at);
  IF to_regprocedure('jumia_order_private.open_native_order_selection(uuid,uuid,timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'native open cannot issue an atomic, bounded traversal selection';
  END IF;

  wrong_host:=pg_temp.selection_observation(scope||'{"environment":"production"}');
  expired:=pg_temp.selection_observation(scope,400);
  PERFORM pg_sleep_until((SELECT to_timestamp((o.evidence->>'expiresAt')::double precision/1000)
    FROM jumia_operational_private.observation o WHERE id=expired));
  permit:=jumia_operational_private.open_observation(scope);
  malformed:=(permit->>'leaseId')::uuid;
  ASSERT malformed IS NOT NULL;
  n:=jumia_operational_private.now_ms();
  ASSERT NOT jumia_operational_private.record_observation(jsonb_build_object(
    'leaseId',malformed,'scope',scope,'shopId',shop,'orderCountries','["NG","KE"]'::jsonb,
    'stockMarketplace',NULL,'observedAt',n,'expiresAt',(permit->>'expiresAt')::bigint));
  ASSERT jumia_order_private.open_native_order_selection(i,NULL,upper_at) IS NULL;
  ASSERT jumia_order_private.open_native_order_selection(i,gen_random_uuid(),upper_at) IS NULL;
  ASSERT jumia_order_private.open_native_order_selection(i,wrong_host,upper_at) IS NULL;
  ASSERT jumia_order_private.open_native_order_selection(i,expired,upper_at) IS NULL;
  ASSERT jumia_order_private.open_native_order_selection(i,malformed,upper_at) IS NULL;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.lease WHERE integration_id=i);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_observation_use
    WHERE observation_id IN (wrong_host,expired,malformed));

  proof:=pg_temp.selection_observation(scope,6000);
  PERFORM set_config('app.test_corrupt_selection','on',true);
  BEGIN
    -- Verify the test fault happens after the primitive has issued a lease.
    ASSERT jumia_order_private.open_native_order_window(i,proof,upper_at) IS NOT NULL;
    ASSERT (SELECT lower_cursor>floor_at FROM jumia_order_private.work_window WHERE integration_id=i);
    RAISE SQLSTATE 'PZ002';
  EXCEPTION WHEN SQLSTATE 'PZ002' THEN NULL;
  END;
  ASSERT jumia_order_private.open_native_order_selection(i,proof,upper_at) IS NULL,'open leaked a broken descriptor';
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.lease WHERE integration_id=i);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_window WHERE integration_id=i);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_observation_use WHERE observation_id=proof);
  PERFORM set_config('app.test_corrupt_selection','nudge',true);
  ASSERT jumia_order_private.open_native_order_selection(i,proof,upper_at) IS NULL,
    'open committed a lower before the native floor that still fits the broad overlap';
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.lease WHERE integration_id=i);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_window WHERE integration_id=i);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_observation_use WHERE observation_id=proof);
  PERFORM set_config('app.test_corrupt_selection','upper',true);
  ASSERT jumia_order_private.open_native_order_selection(i,proof,upper_at) IS NULL,'open committed a different persisted upper';
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.lease WHERE integration_id=i);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_window WHERE integration_id=i);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_observation_use WHERE observation_id=proof);
  PERFORM set_config('app.test_corrupt_selection','off',true);

  first:=jumia_order_private.open_native_order_selection(i,proof,upper_at);
  ASSERT first IS NOT NULL,'first native floor with NULL legacy cursor did not issue';
  target_window:=(first->>'windowId')::uuid;
  old_lease:=(first->>'leaseId')::uuid;
  row_projection:=jsonb_build_object('id',i,'merchant_id',m,'shop_id',shop,'country_code','NG','marketplace_key','market-ng',
    'connection_method','self_authorization','jumia_authorization_id',a,'platform','jumia','is_active',true,
    'sync_config','{"orders":true,"stock":false}'::jsonb);
  ASSERT first=jsonb_build_object('windowId',target_window,'leaseId',old_lease,'credentialVersion','3',
    'priorCursor','2004-05-06T07:08:09Z','updatedAfter','2004-05-06T07:08:09Z','checkpoint','2004-05-06T08:09:10Z',
    'expiresAt',(SELECT o.evidence->'expiresAt' FROM jumia_operational_private.observation o WHERE id=proof),
    'environment','staging','row',row_projection), 'receipt used legacy bounds or returned extra fields';
  ASSERT (SELECT w.id=target_window AND w.lower_cursor=floor_at AND l.prior_cursor=floor_at AND l.upper_cursor=upper_at
    FROM jumia_order_private.work_window w JOIN jumia_order_private.lease l ON l.id=w.active_lease_id
    JOIN jumia_order_private.native_observation_use p ON p.lease_id=l.id AND p.observation_id=proof
    WHERE l.id=old_lease);
  ASSERT jumia_order_private.open_native_order_selection(i,pg_temp.selection_observation(scope),upper_at) IS NULL;

  next_proof:=pg_temp.selection_observation(scope);
  ASSERT jumia_order_private.renew_native_order_selection(target_window,old_lease,next_proof) IS NULL,'still-live lease renewed';
  -- This is the existing private abandoned-state transition, not a shortened expiry.
  UPDATE jumia_order_private.lease SET state='failed' WHERE id=old_lease;
  ASSERT jumia_order_private.renew_native_order_selection(target_window,old_lease,proof) IS NULL,'proof replay renewed';
  ASSERT jumia_order_private.renew_native_order_selection(target_window,old_lease,wrong_host) IS NULL;
  ASSERT jumia_order_private.renew_native_order_selection(target_window,old_lease,expired) IS NULL;
  ASSERT jumia_order_private.renew_native_order_selection(target_window,old_lease,malformed) IS NULL;
  ASSERT jumia_order_private.renew_native_order_selection(gen_random_uuid(),old_lease,next_proof) IS NULL;
  SELECT concat(w.xmin,w.ctid,l.xmin,l.ctid) INTO prior_state
    FROM jumia_order_private.work_window w JOIN jumia_order_private.lease l ON l.id=w.active_lease_id WHERE w.id=target_window;
  PERFORM set_config('app.test_corrupt_selection','on',true);
  ASSERT jumia_order_private.renew_native_order_selection(target_window,old_lease,next_proof) IS NULL,'renew leaked a broken descriptor';
  ASSERT (SELECT w.active_lease_id=old_lease AND w.lower_cursor=floor_at AND l.state='failed'
    AND concat(w.xmin,w.ctid,l.xmin,l.ctid)=prior_state
    FROM jumia_order_private.work_window w JOIN jumia_order_private.lease l ON l.id=w.active_lease_id WHERE w.id=target_window);
  ASSERT (SELECT count(*)=1 FROM jumia_order_private.lease WHERE work_window_id=target_window);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_observation_use WHERE observation_id=next_proof);
  PERFORM set_config('app.test_corrupt_selection','nudge',true);
  ASSERT jumia_order_private.renew_native_order_selection(target_window,old_lease,next_proof) IS NULL,
    'renew committed a moved lower that still fits the broad overlap';
  PERFORM set_config('app.test_corrupt_selection','upper',true);
  ASSERT jumia_order_private.renew_native_order_selection(target_window,old_lease,next_proof) IS NULL,
    'renew committed a different persisted upper';
  ASSERT (SELECT w.active_lease_id=old_lease AND w.lower_cursor=floor_at AND l.state='failed'
    AND concat(w.xmin,w.ctid,l.xmin,l.ctid)=prior_state
    FROM jumia_order_private.work_window w JOIN jumia_order_private.lease l ON l.id=w.active_lease_id WHERE w.id=target_window);
  ASSERT (SELECT count(*)=1 FROM jumia_order_private.lease WHERE work_window_id=target_window);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_observation_use WHERE observation_id=next_proof);
  PERFORM set_config('app.test_corrupt_selection','off',true);

  renewed:=jumia_order_private.renew_native_order_selection(target_window,old_lease,next_proof);
  ASSERT renewed IS NOT NULL;
  new_lease:=(renewed->>'leaseId')::uuid;
  ASSERT new_lease<>old_lease AND (renewed->>'expiresAt')::bigint>(first->>'expiresAt')::bigint;
  ASSERT renewed=first||jsonb_build_object('leaseId',new_lease,'expiresAt',
    (SELECT o.evidence->'expiresAt' FROM jumia_operational_private.observation o WHERE id=next_proof)),
    'renewal recomputed traversal or added fields';
  ASSERT jumia_order_private.renew_native_order_selection(target_window,old_lease,pg_temp.selection_observation(scope)) IS NULL,
    'old lease recovered an active receipt';
  ASSERT (SELECT active_lease_id=new_lease FROM jumia_order_private.work_window WHERE id=target_window);

  proof:=pg_temp.selection_observation(stale_scope);
  UPDATE public.marketplace_integrations SET sync_error='changed physical source' WHERE id=i_stale;
  ASSERT jumia_order_private.open_native_order_selection(i_stale,proof,upper_at) IS NULL,'changed source retained authority';
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_observation_use WHERE observation_id=proof);
  stale:=jumia_order_private.open_native_order_selection(i_stale,pg_temp.selection_observation(stale_scope),upper_at);
  ASSERT stale->>'priorCursor'='2004-05-06T07:08:09Z' AND stale->>'updatedAfter'='2004-05-06T07:08:09Z',
    'stale legacy cursor widened the first traversal';
  ASSERT (SELECT last_sync_at IS NULL AND sync_error='legacy error' FROM public.marketplace_integrations WHERE id=i);
  ASSERT (SELECT last_sync_at=stale_at FROM public.marketplace_integrations WHERE id=i_stale);
  ASSERT (SELECT completed_cursor IS NULL AND completed_lease_id IS NULL
    FROM jumia_order_private.native_checkpoint WHERE integration_id=i);

  FOR proc IN SELECT p.oid FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace
    WHERE ns.nspname='jumia_order_private' AND p.proname IN
      ('open_native_order_selection','renew_native_order_selection','native_order_selection') LOOP
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler',
      'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker','jumia_preflight_proof_writer',
      'jumia_preflight_credential_reader'] LOOP
      ASSERT NOT has_function_privilege(role_name,proc,'EXECUTE'),'receipt exposure to '||role_name;
    END LOOP;
    ASSERT NOT EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) acl
      WHERE p.oid=proc AND acl.grantee=0 AND acl.privilege_type='EXECUTE'),'public receipt exposure';
    ASSERT (SELECT NOT prosecdef FROM pg_proc WHERE oid=proc),'receipt escalates the invoker';
  END LOOP;
END $test$;
ROLLBACK;
