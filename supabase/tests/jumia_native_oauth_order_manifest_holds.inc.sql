-- Part of the outer rollback-only manifest fixture.
DO $limits$
DECLARE receipt jsonb:=pg_temp.oauth_manifest_lease(); request jsonb:=pg_temp.oauth_manifest_request(receipt);
  w_id uuid:=(receipt->>'windowId')::uuid; members jsonb; sz integer; result jsonb; why text;
BEGIN
  FOREACH why IN ARRAY ARRAY['too_many','manifest_limit','member_item_limit','item_budget'] LOOP
    sz:=CASE why WHEN 'too_many' THEN 1002 WHEN 'manifest_limit' THEN 1001 WHEN 'item_budget' THEN 79 ELSE 1 END;
    SELECT jsonb_agg(pg_temp.oauth_manifest_member('synthetic-'||n,CASE WHEN n%2=0 THEN 'NG' ELSE 'KE' END,
      CASE why WHEN 'item_budget' THEN 128 WHEN 'member_item_limit' THEN 129 ELSE 1 END) ORDER BY n)
      INTO members FROM generate_series(1,sz) g(n);
    result:=jumia_order_private.attest_native_oauth_order_window(jsonb_set(request,'{members}',members));
    IF why='too_many' THEN
      ASSERT result IS NULL;
    ELSE
      ASSERT result=jsonb_build_object('status','held','reason',why);
    END IF;
    ASSERT (SELECT NOT w.manifest_attested AND w.verified_lease_id IS NULL AND w.overflow_reason IS NOT DISTINCT FROM
      CASE WHEN why IN ('manifest_limit','item_budget') THEN why END FROM jumia_order_private.work_window w WHERE w.id=w_id);
    ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_member WHERE window_id=w_id);
  END LOOP;
  SELECT jsonb_agg(pg_temp.oauth_manifest_member('synthetic-'||n,'KE',10) ORDER BY n)
    INTO members FROM generate_series(1,1000) g(n);
  ASSERT (jumia_order_private.attest_native_oauth_order_window(jsonb_set(request,'{members}',members))->>'status'='ready') IS TRUE;
  ASSERT (SELECT count(*)=1000 AND sum(m.total_items)=10000 FROM jumia_order_private.work_member m WHERE m.window_id=w_id);
  receipt:=pg_temp.oauth_manifest_lease();
  w_id:=(receipt->>'windowId')::uuid;
  request:=jsonb_set(pg_temp.oauth_manifest_request(receipt),'{members}','[]');
  ASSERT (jumia_order_private.attest_native_oauth_order_window(request)=request||'{"status":"ready"}') IS TRUE;
  ASSERT (SELECT manifest_attested AND verified_lease_id=w_id FROM jumia_order_private.work_window WHERE id=w_id);
  ASSERT jumia_order_private.finish_work_window(w_id,'2004-01-01T12:40:00Z') IS FALSE;
END $limits$;

DO $effects_and_sa$
DECLARE receipt jsonb:=pg_temp.oauth_manifest_lease(); request jsonb:=pg_temp.oauth_manifest_request(receipt);
  w_id uuid:=(receipt->>'windowId')::uuid; m uuid:=(receipt#>>'{row,merchant_id}')::uuid;
  a uuid:=gen_random_uuid(); i uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); sa uuid;
  ret jsonb; sa_request jsonb; n uuid:=gen_random_uuid(); owner_row jsonb; sampled timestamptz:=clock_timestamp();
BEGIN
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(a,m,repeat('c',64),repeat('s',64),clock_timestamp()+interval '1 hour',1);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
    connection_method,jumia_authorization_id,last_sync_at,sync_config)
    VALUES(i,m,'jumia',s::text,'fixture-sa','NG',true,'self_authorization',a,'2004-01-01T12:34:56Z','{"orders":true}');
  sa:=jumia_order_private.open_work_window(i,'production','2004-01-01T12:40:00Z',clock_timestamp()+interval '10 seconds');
  ASSERT sa IS NOT NULL;
  sa_request:=jsonb_build_object('leaseId',sa,'credentialVersion','1','scope',jsonb_build_object(
    'merchantId',m,'integrationId',i,'shopId',s,'environment','production','marketplaceKey','fixture-sa',
    'countryCode','NG','authorizationId',a),'priorCursor',request->'priorCursor','updatedAfter','2004-01-01T12:24:56Z',
    'updatedBefore',request->'updatedBefore','members',jsonb_build_array((request#>'{members,0}')-'countryCode'));
  ASSERT (jumia_order_private.lock_native_oauth_order_lease(sa)).id IS NULL;
  ASSERT jumia_order_private.attest_native_oauth_order_window(sa_request) IS NULL;
  ret:=jumia_order_private.attest_work_window(sa_request);
  ASSERT (ret=sa_request||jsonb_build_object('status','ready','members',
    jsonb_build_array((sa_request#>'{members,0}')||'{"status":"pending"}'))) IS TRUE;
  ASSERT (SELECT country_code IS NULL FROM jumia_order_private.work_member WHERE window_id=sa AND order_id='sample-ng');

  INSERT INTO jumia_order_private.notification_receipt(environment,merchant_id,shop_id,marketplace_key,order_id,baci_order_id,
    attempt_id,attempted_at,attempt_lease_id,attempt_expires_at)
    VALUES('staging',m,receipt#>>'{row,shop_id}','oauth','sample-ng',gen_random_uuid(),gen_random_uuid(),sampled,
      gen_random_uuid(),sampled+interval '12 seconds'),
    ('production',m,receipt#>>'{row,shop_id}','oauth','does-not-overlap',gen_random_uuid(),gen_random_uuid(),sampled,
      gen_random_uuid(),sampled+interval '12 seconds');
  ASSERT (jumia_order_private.attest_native_oauth_order_window(request)->>'status'='ready') IS TRUE,
    'unrelated delivery receipt poisoned the exact selection';
  -- A synthetic unexplained import under the current window is a hold.
  -- Do not adopt it even with the same order ID and unchanged manifest.
  INSERT INTO jumia_order_private.work_import(window_id,order_id,input_digest,canonical_id,canonical_xmin,
    item_count,item_versions,recorded_xid) VALUES(w_id,'sample-ng',sha256('fixture'::bytea),gen_random_uuid(),
      '1'::xid,1,'[{}]',txid_current());
  ASSERT jumia_order_private.attest_native_oauth_order_window(request) IS NULL,'unproven import became a ready member';
  DELETE FROM jumia_order_private.work_import WHERE window_id=w_id;
  INSERT INTO jumia_order_private.notification_receipt(environment,merchant_id,shop_id,marketplace_key,order_id,baci_order_id,
    attempt_id,attempted_at,attempt_lease_id,attempt_expires_at)
    VALUES('production',m,receipt#>>'{row,shop_id}','oauth','sample-ng',gen_random_uuid(),n,sampled,
      gen_random_uuid(),sampled+interval '12 seconds');
  SELECT to_jsonb(w) INTO STRICT owner_row FROM jumia_order_private.work_window w WHERE w.id=w_id;
  ASSERT jumia_order_private.attest_native_oauth_order_window(request) IS NULL,'held delivery attempt was treated as ready';
  ASSERT jumia_order_private.attest_native_oauth_order_window(jsonb_set(request,'{members}','[]')) IS NULL,
    'changed listing omitted an unresolved order from the retained manifest';
  UPDATE jumia_order_private.notification_receipt SET delivered_at=clock_timestamp() WHERE attempt_id=n;
  ASSERT jumia_order_private.attest_native_oauth_order_window(request) IS NULL,'legacy delivery became OAuth completion';
  ASSERT (SELECT to_jsonb(w)=owner_row FROM jumia_order_private.work_window w WHERE w.id=w_id);
  ASSERT (SELECT count(*)=2 FROM jumia_order_private.work_member WHERE window_id=w_id);
END $effects_and_sa$;

DO $stale$
DECLARE mode text; receipt jsonb; request jsonb; alternate jsonb; w_id uuid; m uuid; i uuid; f uuid; s uuid;
  lease_row jumia_order_private.lease; new_lease uuid; claim record; old_window uuid; use_id uuid;
  checkpoint_scope jsonb; snapshot jsonb;
  binding bytea:=sha256('synthetic manifest binding'::bytea);
  rotated bytea:=sha256('synthetic manifest rotated envelope'::bytea);
BEGIN
  FOREACH mode IN ARRAY ARRAY['source','checkpoint','bounds','superseded','missing_use','crossed_use','pending_and_rotated','plan'] LOOP
    receipt:=pg_temp.oauth_manifest_lease();
    request:=pg_temp.oauth_manifest_request(receipt);
    w_id:=(receipt->>'windowId')::uuid; m:=(receipt#>>'{row,merchant_id}')::uuid;
    i:=(receipt#>>'{row,id}')::uuid; f:=(receipt#>>'{oauthAuthority,familyId}')::uuid; s:=(receipt#>>'{row,shop_id}')::uuid;
    CASE mode
      WHEN 'source' THEN UPDATE public.marketplace_integrations SET sync_error=sync_error WHERE id=i;
      WHEN 'checkpoint' THEN UPDATE jumia_order_private.native_checkpoint SET completed_cursor='2004-01-01T12:40:00Z',
        completed_lease_id=w_id WHERE integration_id=i;
      WHEN 'bounds' THEN UPDATE jumia_order_private.work_window SET lower_cursor=lower_cursor+interval '1 second' WHERE id=w_id;
      WHEN 'superseded' THEN
        old_window:=gen_random_uuid();
        UPDATE jumia_order_private.work_window SET superseded_by=old_window WHERE id=w_id;
        INSERT INTO jumia_order_private.work_window(id,integration_id,active_lease_id,lower_cursor)
          VALUES(old_window,i,old_window,'2004-01-01T12:34:56Z');
      WHEN 'plan' THEN UPDATE public.merchants SET plan_expires_at=clock_timestamp()-interval '1 second' WHERE id=m;
      WHEN 'pending_and_rotated' THEN
        SELECT * INTO STRICT claim FROM jumia_oauth_private.claim_refresh(
          f,m,'production',binding,i,s,1,clock_timestamp()+interval '15 seconds');
        ASSERT claim.claim_id IS NOT NULL;
        ASSERT jumia_order_private.attest_native_oauth_order_window(request) IS NULL;
        INSERT INTO jumia_oauth_private.verified_refresh(claim_id,sealed_sha256,verified_at,token_expires_at)
          VALUES(claim.claim_id,sha256(rotated),clock_timestamp(),clock_timestamp()+interval '1 hour');
        ASSERT jumia_oauth_private.confirm_refresh(f,m,'production',binding,i,s,1,claim.claim_id,rotated)=2;
      ELSE
        SELECT l.* INTO STRICT lease_row FROM jumia_order_private.lease l WHERE l.id=w_id;
        new_lease:=gen_random_uuid();
        UPDATE jumia_order_private.lease SET state='failed' WHERE id=w_id;
        lease_row.id:=new_lease;
        INSERT INTO jumia_order_private.lease SELECT (lease_row).*;
        UPDATE jumia_order_private.work_window SET active_lease_id=new_lease WHERE id=w_id;
        request:=jsonb_set(request,'{leaseId}',to_jsonb(new_lease));
        IF mode='crossed_use' THEN
          alternate:=pg_temp.oauth_manifest_lease();
          SELECT x.scope INTO STRICT checkpoint_scope FROM jumia_order_private.native_checkpoint x
            WHERE x.integration_id=(alternate#>>'{row,id}')::uuid;
          use_id:=pg_temp.oauth_manifest_proof(checkpoint_scope);
          INSERT INTO jumia_order_private.native_observation_use(observation_id,lease_id,integration_stamp,grant_stamp)
            SELECT o.id,new_lease,o.integration_stamp,o.grant_stamp FROM jumia_operational_private.observation o WHERE o.id=use_id;
        END IF;
    END CASE;
    SELECT to_jsonb(w) INTO STRICT snapshot FROM jumia_order_private.work_window w WHERE w.id=w_id;
    ASSERT (jumia_order_private.lock_native_oauth_order_lease((request->>'leaseId')::uuid)).id IS NULL,'validator admitted '||mode;
    ASSERT jumia_order_private.attest_native_oauth_order_window(request) IS NULL,'invalid generation attested: '||mode;
    ASSERT (SELECT to_jsonb(w)=snapshot FROM jumia_order_private.work_window w WHERE w.id=w_id),'hold changed window: '||mode;
    ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_member WHERE window_id=w_id),'hold persisted a member: '||mode;
  END LOOP;
END $stale$;

CREATE TEMP SEQUENCE manifest_mutation_entries;
CREATE FUNCTION pg_temp.change_before_manifest_return() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE mode text:=current_setting('fixture.oauth_manifest_deny',true); deadline timestamptz; plan_deadline timestamptz;
  merchant uuid;
BEGIN
  IF mode IS NULL OR mode='off' OR NEW.verified_lease_id IS NULL THEN RETURN NEW; END IF;
  SELECT l.expires_at,l.merchant_id INTO STRICT deadline,merchant FROM jumia_order_private.lease l WHERE l.id=NEW.active_lease_id;
  ASSERT NEW.manifest_attested AND NEW.verified_lease_id=NEW.active_lease_id;
  ASSERT (SELECT count(*)=2 FROM jumia_order_private.work_member WHERE window_id=NEW.id);
  PERFORM nextval('pg_temp.manifest_mutation_entries');
  CASE mode
    WHEN 'country' THEN UPDATE jumia_order_private.work_member SET country_code='KE' WHERE window_id=NEW.id AND order_id='sample-ng';
    WHEN 'source' THEN UPDATE public.marketplace_integrations SET sync_error=sync_error WHERE id=NEW.integration_id;
    WHEN 'proof' THEN PERFORM pg_sleep_until(deadline+interval '3 milliseconds');
    WHEN 'plan' THEN
      SELECT m.plan_expires_at INTO STRICT plan_deadline FROM public.merchants m WHERE m.id=merchant;
      ASSERT private.merchant_has_marketplace_sync_v1(merchant,clock_timestamp());
      PERFORM pg_sleep_until(plan_deadline+interval '3 milliseconds');
      ASSERT NOT private.merchant_has_marketplace_sync_v1(merchant,clock_timestamp()) AND clock_timestamp()<deadline;
  END CASE;
  RETURN NEW;
END $$;
CREATE TRIGGER test_change_before_manifest_return AFTER UPDATE ON jumia_order_private.work_window
  FOR EACH ROW EXECUTE FUNCTION pg_temp.change_before_manifest_return();

DO $rollback$
DECLARE mode text; receipt jsonb; request jsonb; w_id uuid; m uuid; n integer:=0; snapshot jsonb;
BEGIN
  FOREACH mode IN ARRAY ARRAY['country','source','proof','plan'] LOOP
    receipt:=pg_temp.oauth_manifest_lease(CASE WHEN mode='proof' THEN 1000 ELSE 10000 END);
    request:=pg_temp.oauth_manifest_request(receipt);
    w_id:=(receipt->>'windowId')::uuid; m:=(receipt#>>'{row,merchant_id}')::uuid;
    IF mode='plan' THEN UPDATE public.merchants SET plan_expires_at=clock_timestamp()+interval '1 second' WHERE id=m; END IF;
    SELECT to_jsonb(w) INTO STRICT snapshot FROM jumia_order_private.work_window w WHERE w.id=w_id;
    n:=n+1;
    PERFORM set_config('fixture.oauth_manifest_deny',mode,true);
    ASSERT jumia_order_private.attest_native_oauth_order_window(request) IS NULL,'provisional verification escaped '||mode;
    PERFORM set_config('fixture.oauth_manifest_deny','off',true);
    ASSERT (SELECT is_called AND last_value=n FROM pg_temp.manifest_mutation_entries),'fixture missed post-write boundary: '||mode;
    ASSERT (SELECT to_jsonb(w)=snapshot FROM jumia_order_private.work_window w WHERE w.id=w_id);
    ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_member WHERE window_id=w_id);
  END LOOP;
END $rollback$;
