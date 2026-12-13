-- Included inside the outer selection transaction.
DO $revoked$
DECLARE source jsonb:=pg_temp.oauth_selection_source();
  selected jsonb:=source->'scope'; i uuid:=(selected->>'integrationId')::uuid; m uuid:=(selected->>'merchantId')::uuid;
  proof uuid:=pg_temp.oauth_selection_proof(selected); old uuid:=gen_random_uuid(); auth_id uuid:=gen_random_uuid();
  other jsonb:=pg_temp.oauth_selection_source()->'scope'; sibling_id uuid:=gen_random_uuid();
  wrong_namespace jsonb:=pg_temp.oauth_selection_source('{"orders":true}','oauth-alias')->'scope';
  wrong_set uuid:=pg_temp.oauth_selection_proof(selected,'["NG"]');
  extra_set uuid:=pg_temp.oauth_selection_proof(selected,'["GH","KE","NG"]');
  upper_at constant timestamptz:='2004-01-01T12:40:00Z'; invalid_upper timestamptz; actual record;
BEGIN
  ASSERT jumia_order_private.open_native_oauth_order_selection(i,(source->>'history')::uuid,upper_at) IS NULL;
  ASSERT jumia_order_private.open_native_oauth_order_selection(i,(source->>'floorProof')::uuid,upper_at) IS NULL;
  ASSERT jumia_order_private.open_native_oauth_order_selection(i,wrong_set,upper_at) IS NULL;
  ASSERT jumia_order_private.open_native_oauth_order_selection(i,extra_set,upper_at) IS NULL;
  ASSERT jumia_order_private.open_native_oauth_order_selection(i,pg_temp.oauth_selection_proof(other),upper_at) IS NULL;
  ASSERT jumia_order_private.open_native_oauth_order_selection((wrong_namespace->>'integrationId')::uuid,
    pg_temp.oauth_selection_proof(wrong_namespace),upper_at) IS NULL,'noncanonical source namespace opened work';
  ASSERT jumia_order_private.open_native_oauth_order_selection(i,
    (jumia_operational_private.open_observation(selected)->>'leaseId')::uuid,upper_at) IS NULL;
  FOREACH invalid_upper IN ARRAY ARRAY['2004-01-01T12:34:56Z'::timestamptz,
    '2004-01-01T12:40:00.001Z','infinity','2004-01-02T12:34:57Z','2099-01-01Z'] LOOP
    ASSERT jumia_order_private.open_native_oauth_order_selection(i,proof,invalid_upper) IS NULL;
  END LOOP;
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,sync_config)
    VALUES(sibling_id,m,'jumia','  '||upper(selected->>'shopId')||'  ','oauth-obsolete','GH',true,'oauth','{"orders":false}');
  ASSERT jumia_operational_private.read_observation(proof,selected) IS NOT NULL;
  ASSERT jumia_order_private.open_native_oauth_order_selection(i,proof,upper_at) IS NULL,'ambiguous same-shop sibling opened work';
  UPDATE public.marketplace_integrations SET is_active=false WHERE id=sibling_id;

  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(auth_id,m,repeat('d',64),repeat('f',64),clock_timestamp()+interval '20 minutes',1);
  -- Old unqualified positional INSERT and NULL-filled tail must still work.
  -- This detached synthetic old lease is open but expired and not adoptable.
  INSERT INTO jumia_order_private.lease VALUES(old,m,i,auth_id,'production',selected->>'shopId','legacy-ng','NG',
    1,'1'::xid,'1'::xid,'2004-01-01Z','{}','2004-01-02Z','2004-01-03Z','2004-01-03T00:01:00Z',false,'open',NULL);
  SELECT l.oauth_family_id,l.order_countries INTO STRICT actual FROM jumia_order_private.lease l WHERE l.id=old;
  ASSERT actual.oauth_family_id IS NULL AND actual.order_countries IS NULL;
  ASSERT jumia_order_private.open_native_oauth_order_selection(i,proof,upper_at) IS NULL,'detached open legacy lease was ignored';
  UPDATE jumia_order_private.lease SET state='failed' WHERE id=old;
  INSERT INTO jumia_order_private.work_window(id,integration_id,active_lease_id,lower_cursor)
    VALUES(old,i,old,'2004-01-01Z');
  UPDATE jumia_order_private.lease SET work_window_id=old WHERE id=old;
  ASSERT jumia_order_private.open_native_oauth_order_selection(i,proof,upper_at) IS NULL,'unfinished legacy window was ignored';
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_observation_use WHERE observation_id=proof);
  ASSERT (SELECT count(*)=1 FROM jumia_order_private.lease WHERE integration_id=i);
  ASSERT (SELECT count(*)=1 FROM jumia_order_private.work_window WHERE integration_id=i);
END $revoked$;

DO $revision_and_overlap$
DECLARE selected jsonb:=pg_temp.oauth_selection_source()->'scope'; rotated jsonb;
  m uuid:=(selected->>'merchantId')::uuid; i uuid:=(selected->>'integrationId')::uuid;
  s uuid:=(selected->>'shopId')::uuid; f uuid:=(selected->>'familyId')::uuid;
  proof uuid:=pg_temp.oauth_selection_proof(selected); claim record; first jsonb; subsequent jsonb;
  prior_id uuid; new_id uuid; upper_at constant timestamptz:='2004-01-01T12:50:00Z';
  binding bytea:=sha256('synthetic selection binding'::bytea);
  refreshed bytea:=sha256('synthetic selection rotated envelope'::bytea);
BEGIN
  SELECT * INTO STRICT claim FROM jumia_oauth_private.claim_refresh(
    f,m,'production',binding,i,s,1,clock_timestamp()+interval '15 seconds');
  ASSERT claim.claim_id IS NOT NULL;
  ASSERT jumia_order_private.open_native_oauth_order_selection(i,proof,upper_at) IS NULL,'pending family opened work';
  INSERT INTO jumia_oauth_private.verified_refresh(claim_id,sealed_sha256,verified_at,token_expires_at)
    VALUES(claim.claim_id,sha256(refreshed),clock_timestamp(),clock_timestamp()+interval '1 hour');
  ASSERT jumia_oauth_private.confirm_refresh(f,m,'production',binding,i,s,1,claim.claim_id,refreshed)=2;
  rotated:=selected||'{"grantRevision":"2"}';
  ASSERT jumia_order_private.open_native_oauth_order_selection(i,proof,upper_at) IS NULL,'old revision opened work';
  first:=jumia_order_private.open_native_oauth_order_selection(i,pg_temp.oauth_selection_proof(rotated),upper_at);
  ASSERT (first->>'credentialVersion'='2' AND first#>>'{oauthAuthority,credentialVersion}'='2') IS TRUE;
  ASSERT EXISTS(SELECT FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=i AND c.scope=selected
    AND c.completed_cursor IS NULL);
  prior_id:=(first->>'leaseId')::uuid;

  -- Model a retained completed checkpoint expressly as owner fixture data.
  -- None of these finish effects is available to the new OAuth opener.
  UPDATE jumia_order_private.lease SET state='finished' WHERE id=prior_id;
  UPDATE jumia_order_private.work_window SET manifest_attested=true,verified_lease_id=prior_id,finished_at=clock_timestamp()
    WHERE id=prior_id;
  UPDATE jumia_order_private.native_checkpoint SET completed_cursor=upper_at,completed_lease_id=prior_id WHERE integration_id=i;
  subsequent:=jumia_order_private.open_native_oauth_order_selection(i,pg_temp.oauth_selection_proof(rotated),'2004-01-01T13:15:00Z');
  new_id:=(subsequent->>'leaseId')::uuid;
  ASSERT new_id IS NOT NULL AND new_id<>prior_id;
  ASSERT subsequent->>'priorCursor'='2004-01-01T12:50:00Z' AND subsequent->>'updatedAfter'='2004-01-01T12:40:00Z'
    AND subsequent->>'checkpoint'='2004-01-01T13:15:00Z';
  ASSERT EXISTS(SELECT FROM jumia_order_private.lease l JOIN jumia_order_private.work_window w ON w.id=l.work_window_id
    JOIN jumia_order_private.native_observation_use u ON u.lease_id=l.id
    WHERE l.id=new_id AND l.prior_cursor=upper_at AND w.lower_cursor='2004-01-01T12:40:00Z'
      AND l.upper_cursor='2004-01-01T13:15:00Z' AND u.prior_completed_lease_id=prior_id);
END $revision_and_overlap$;

CREATE TEMP SEQUENCE oauth_selection_mutations;
CREATE FUNCTION pg_temp.corrupt_oauth_selection_use() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('fixture.oauth_selection_deny',true)='use' AND NEW.lease_id IS NOT NULL THEN
    NEW.grant_stamp:='not-the-pinned-physical-version';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER oauth_selection_corrupt_use
  BEFORE INSERT ON jumia_order_private.native_observation_use FOR EACH ROW EXECUTE FUNCTION pg_temp.corrupt_oauth_selection_use();

CREATE FUNCTION pg_temp.corrupt_oauth_selection() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE mode text:=current_setting('fixture.oauth_selection_deny',true); l jumia_order_private.lease;
  plan_deadline timestamptz;
BEGIN
  IF mode IS NULL OR mode='off' OR NEW.lease_id IS NULL THEN RETURN NEW; END IF;
  SELECT x.* INTO STRICT l FROM jumia_order_private.lease x WHERE x.id=NEW.lease_id;
  ASSERT EXISTS(SELECT FROM jumia_order_private.work_window w WHERE w.id=l.work_window_id);
  ASSERT EXISTS(SELECT FROM jumia_order_private.native_observation_use u WHERE u.lease_id=l.id);
  PERFORM nextval('pg_temp.oauth_selection_mutations');
  CASE mode
    WHEN 'bounds' THEN UPDATE jumia_order_private.work_window SET lower_cursor=lower_cursor+interval '1 second' WHERE id=l.id;
    WHEN 'countries' THEN UPDATE jumia_order_private.lease SET order_countries='["NG"]' WHERE id=l.id;
    WHEN 'missing' THEN UPDATE jumia_order_private.lease SET id=gen_random_uuid() WHERE id=l.id;
    WHEN 'integration' THEN UPDATE public.marketplace_integrations SET sync_error=sync_error WHERE id=l.integration_id;
    WHEN 'grant' THEN UPDATE jumia_oauth_private.family SET revision=revision WHERE id=l.oauth_family_id;
    WHEN 'proof' THEN PERFORM pg_sleep_until(l.expires_at+interval '5 milliseconds');
    WHEN 'use' THEN ASSERT NEW.grant_stamp='not-the-pinned-physical-version';
    WHEN 'bad_projection' THEN ASSERT l.prior_config->>'stock'='no';
    WHEN 'plan' THEN
      SELECT m.plan_expires_at INTO STRICT plan_deadline FROM public.merchants m WHERE m.id=l.merchant_id;
      ASSERT private.merchant_has_marketplace_sync_v1(l.merchant_id,clock_timestamp());
      ASSERT plan_deadline<l.expires_at;
      PERFORM pg_sleep_until(plan_deadline+interval '5 milliseconds');
      ASSERT NOT private.merchant_has_marketplace_sync_v1(l.merchant_id,clock_timestamp()) AND clock_timestamp()<l.expires_at;
    ELSE RAISE EXCEPTION 'unknown test hold mode';
  END CASE;
  RETURN NEW;
END $$;
CREATE TRIGGER oauth_selection_corrupt_after_use
  AFTER INSERT ON jumia_order_private.native_observation_use FOR EACH ROW EXECUTE FUNCTION pg_temp.corrupt_oauth_selection();

DO $rollback$
DECLARE mode text; selected jsonb; i uuid; m uuid; proof uuid; n integer:=0; before_cursor jsonb;
  upper_at constant timestamptz:='2004-01-01T12:40:00Z';
BEGIN
  FOREACH mode IN ARRAY ARRAY['bounds','countries','missing','integration','grant','use','proof','plan','bad_projection'] LOOP
    PERFORM set_config('fixture.oauth_selection_deny','off',true);
    selected:=pg_temp.oauth_selection_source(CASE WHEN mode='bad_projection' THEN '{"orders":true,"stock":"no"}'::jsonb
      ELSE '{"orders":true,"stock":true}'::jsonb END)->'scope';
    i:=(selected->>'integrationId')::uuid; m:=(selected->>'merchantId')::uuid;
    IF mode='plan' THEN UPDATE public.merchants SET plan_expires_at=clock_timestamp()+interval '1 second' WHERE id=m; END IF;
    proof:=pg_temp.oauth_selection_proof(selected,'["KE","NG"]',CASE WHEN mode='proof' THEN 1000 ELSE 10000 END);
    ASSERT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,selected));
    SELECT to_jsonb(c) INTO STRICT before_cursor FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=i;
    n:=n+1;
    PERFORM set_config('fixture.oauth_selection_deny',mode,true);
    ASSERT jumia_order_private.open_native_oauth_order_selection(i,proof,upper_at) IS NULL,'selection did not hold: '||mode;
    PERFORM set_config('fixture.oauth_selection_deny','off',true);
    ASSERT (SELECT is_called AND last_value=n FROM pg_temp.oauth_selection_mutations),'fixture missed the post-write boundary: '||mode;
    ASSERT NOT EXISTS(SELECT FROM jumia_order_private.lease WHERE integration_id=i),'stranded lease: '||mode;
    ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_window WHERE integration_id=i),'stranded window: '||mode;
    ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_observation_use WHERE observation_id=proof),'stranded seal use: '||mode;
    ASSERT (SELECT to_jsonb(c)=before_cursor FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=i);
    IF mode='plan' THEN
      UPDATE public.merchants SET plan_expires_at=NULL WHERE id=m;
      ASSERT jumia_order_private.open_native_oauth_order_selection(i,proof,upper_at) IS NOT NULL,'plan failure consumed a still-live seal';
    END IF;
  END LOOP;
END $rollback$;
