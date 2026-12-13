-- Genuine synthetic OAuth manifest, canonical/cache and delivered attempts.
BEGIN;
SET LOCAL TIME ZONE 'Pacific/Kiritimati';
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL synchronous_commit=on;
\ir jumia_native_oauth_order_effect_fixture.inc.sql

CREATE FUNCTION pg_temp.native_finish_import(p_input jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE result jsonb; lease_id uuid:=(p_input->>'leaseId')::uuid; member_id text:=p_input->>'orderId';
BEGIN
  result:=jumia_order_private.import_native_oauth_order_member_with_cache(lease_id,member_id,
    p_input->>'listingFingerprint',p_input->'projection',p_input->'items',p_input->'cacheFrame',p_input->'effectScope');
  ASSERT result->>'canonicalId' IS NOT NULL AND result->>'jumiaOrderId'=member_id,'fixture did not import exact native effects';
  RETURN jsonb_build_object('leaseId',lease_id,'orderId',member_id,'canonicalId',result->'canonicalId');
END $$;

CREATE FUNCTION pg_temp.native_finish_delivery(p_ref jsonb,p_confirm boolean DEFAULT true) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE lease_id uuid:=(p_ref->>'leaseId')::uuid; member_id text:=p_ref->>'orderId';
  canonical uuid:=(p_ref->>'canonicalId')::uuid; claim jsonb; attempt uuid;
BEGIN
  claim:=jumia_order_private.claim_native_oauth_order_notification(lease_id,member_id,canonical);
  attempt:=(claim->>'attemptId')::uuid;
  ASSERT (claim->>'status'='claimed' AND attempt IS NOT NULL) IS TRUE,'fixture did not claim exact native effect';
  IF p_confirm THEN
    ASSERT jumia_order_private.confirm_native_oauth_order_notification(lease_id,member_id,canonical,attempt)='{"status":"delivered"}';
    ASSERT jumia_order_private.native_oauth_order_notification_delivered(lease_id,member_id,canonical);
  END IF;
  RETURN attempt;
END $$;

CREATE FUNCTION pg_temp.native_finish_empty(p_ttl bigint DEFAULT 10000) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE old_ids uuid[]; lease_id uuid;
BEGIN
  SELECT coalesce(array_agg(l.id),'{}'::uuid[]) INTO old_ids FROM jumia_order_private.lease l;
  -- Task 26 returns only import inputs; compare synthetic IDs to locate the
  -- just-attested empty work without assuming an empty replay database.
  ASSERT pg_temp.native_oauth_effect_seed(p_ttl,0)='[]'::jsonb;
  SELECT l.id INTO STRICT lease_id FROM jumia_order_private.lease l WHERE NOT l.id=ANY(old_ids);
  RETURN lease_id;
END $$;

CREATE FUNCTION pg_temp.native_finish_latest(p_first uuid,p_upper timestamptz) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE c jumia_order_private.native_checkpoint; receipt jsonb; request jsonb;
BEGIN
  SELECT c2.* INTO STRICT c FROM jumia_order_private.native_checkpoint c2 WHERE c2.completed_lease_id=p_first;
  receipt:=jumia_order_private.open_native_oauth_order_selection(c.integration_id,
    pg_temp.native_effect_observation(c.scope,10000),p_upper);
  ASSERT receipt IS NOT NULL,'fixture could not open fresh work from genuine completed anchor';
  request:=jsonb_build_object('leaseId',receipt->'leaseId','credentialVersion',receipt->'credentialVersion',
    'scope',jsonb_build_object('merchantId',receipt#>'{row,merchant_id}','integrationId',receipt#>'{row,id}',
      'shopId',receipt#>'{row,shop_id}','environment',receipt->'environment','marketplaceKey','oauth',
      'countryCode',NULL,'authorizationId',NULL,'oauthAuthority',receipt->'oauthAuthority'),
    'priorCursor',receipt->'priorCursor','updatedAfter',receipt->'updatedAfter','updatedBefore',receipt->'checkpoint','members','[]'::jsonb);
  ASSERT (jumia_order_private.attest_native_oauth_order_window(request)->>'status'='ready') IS TRUE;
  RETURN (receipt->>'leaseId')::uuid;
END $$;

\if :{?oauth_finish_session_setup}
DO $seed$
DECLARE inputs jsonb:=pg_temp.native_oauth_effect_seed(5500); seed uuid:=(inputs#>>'{0,leaseId}')::uuid;
BEGIN
  PERFORM pg_temp.native_finish_delivery(pg_temp.native_finish_import(inputs->0));
  PERFORM pg_temp.native_finish_delivery(pg_temp.native_finish_import(inputs->1));
  PERFORM set_config('fixture.finish_lease',seed::text,true);
END $seed$;
SELECT jsonb_build_object('lease',l.id,'integration',l.integration_id)
FROM jumia_order_private.lease l WHERE l.id=current_setting('fixture.finish_lease')::uuid;
COMMIT;
\else
DO $availability$
DECLARE inputs jsonb:=pg_temp.native_oauth_effect_seed(); seed uuid:=(inputs#>>'{0,leaseId}')::uuid;
BEGIN
  ASSERT EXISTS(SELECT FROM jumia_order_private.work_window w WHERE w.active_lease_id=seed
    AND w.manifest_attested AND w.verified_lease_id=seed);
  ASSERT (SELECT array_agg(m.country_code ORDER BY m.country_code)=ARRAY['KE','NG']
    FROM jumia_order_private.work_member m WHERE m.window_id=seed);
  IF to_regprocedure('jumia_order_private.finish_native_oauth_order_window(uuid,timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'a genuine current two-country OAuth manifest has no exact native finish';
  END IF;
  ASSERT jumia_order_private.finish_native_oauth_order_window(seed,'2004-01-01T12:40:00Z') IS FALSE;
END $availability$;

DO $current_and_terminal$
DECLARE inputs jsonb:=pg_temp.native_oauth_effect_seed(); first jsonb; second jsonb; pending_attempt uuid;
  witness uuid:=(inputs#>>'{0,leaseId}')::uuid; l jumia_order_private.lease; next_id uuid;
  upper_at constant timestamptz:='2004-01-01T12:40:00Z'; next_at constant timestamptz:='2004-01-01T12:45:00Z';
  old_source jsonb; source_state jsonb; counts_before jsonb; counts_after jsonb;
  role_name text; proc_oid oid;
BEGIN
  SELECT * INTO STRICT l FROM jumia_order_private.lease WHERE id=witness;
  SELECT to_jsonb(s) INTO STRICT old_source FROM public.marketplace_integrations s WHERE s.id=l.integration_id;
  ASSERT jumia_order_private.finish_work_window(witness,upper_at) IS FALSE,'old SA writer advanced OAuth';
  ASSERT jumia_order_private.finish_native_oauth_order_window(gen_random_uuid(),upper_at) IS FALSE;
  ASSERT jumia_order_private.finish_native_oauth_order_window(witness,upper_at+interval '1 second') IS FALSE;
  ASSERT jumia_order_private.finish_native_oauth_order_window(witness,upper_at+interval '1 millisecond') IS FALSE;
  ASSERT jumia_order_private.finish_native_oauth_order_window(witness,'infinity') IS FALSE;
  ASSERT jumia_order_private.finish_native_oauth_order_window(witness,upper_at) IS FALSE,'verified but unprocessed manifest advanced';
  first:=pg_temp.native_finish_import(inputs->0);
  PERFORM pg_temp.native_finish_delivery(first);
  ASSERT jumia_order_private.finish_native_oauth_order_window(witness,upper_at) IS FALSE,'missing second import advanced';
  second:=pg_temp.native_finish_import(inputs->1);
  ASSERT jumia_order_private.finish_native_oauth_order_window(witness,upper_at) IS FALSE,'missing second delivery advanced';
  pending_attempt:=pg_temp.native_finish_delivery(second,false);
  ASSERT jumia_order_private.finish_native_oauth_order_window(witness,upper_at) IS FALSE,'unconfirmed attempt advanced';
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_terminal WHERE lease_id=witness);
  ASSERT (SELECT c.completed_cursor IS NULL AND c.completed_lease_id IS NULL
    FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=l.integration_id);
  ASSERT (SELECT v.state='open' FROM jumia_order_private.lease v WHERE v.id=witness),'rejection burned the original lease';
  ASSERT jumia_order_private.confirm_native_oauth_order_notification(witness,second->>'orderId',
    (second->>'canonicalId')::uuid,pending_attempt)='{"status":"delivered"}';
  SELECT jsonb_build_array(
    (SELECT count(*) FROM jumia_order_private.native_oauth_order_effect e WHERE e.lease_id=witness),
    (SELECT count(*) FROM jumia_order_private.native_oauth_notification_attempt n WHERE n.lease_id=witness),
    (SELECT count(*) FROM jumia_order_private.native_oauth_notification_delivery d
      JOIN jumia_order_private.native_oauth_notification_attempt n ON n.attempt_id=d.attempt_id WHERE n.lease_id=witness),
    (SELECT count(*) FROM public.orders WHERE merchant_id=l.merchant_id),
    (SELECT count(*) FROM public.jumia_orders WHERE merchant_id=l.merchant_id),
    (SELECT count(*) FROM jumia_quota_private.slots)) INTO counts_before;
  ASSERT counts_before->0='2' AND counts_before->1='2' AND counts_before->2='2';
  ASSERT jumia_order_private.finish_native_oauth_order_window(witness,upper_at) IS TRUE,'exact two-country delivery did not finish';
  ASSERT EXISTS(SELECT FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=l.integration_id
    AND c.completed_cursor=upper_at AND c.completed_lease_id=witness);
  ASSERT EXISTS(SELECT FROM jumia_order_private.work_window w JOIN jumia_order_private.lease v ON v.id=w.active_lease_id
    JOIN jumia_order_private.native_oauth_order_terminal t ON t.window_id=w.id AND t.lease_id=v.id
    JOIN jumia_order_private.native_observation_use u ON u.lease_id=v.id AND u.observation_id=t.observation_id
    WHERE w.id=l.work_window_id AND w.manifest_attested AND w.active_lease_id=witness AND w.verified_lease_id=witness
      AND w.finished_at>=v.opened_at AND w.finished_at<v.expires_at AND v.state='finished');
  SELECT jsonb_build_array(
    (SELECT count(*) FROM jumia_order_private.native_oauth_order_effect e WHERE e.lease_id=witness),
    (SELECT count(*) FROM jumia_order_private.native_oauth_notification_attempt n WHERE n.lease_id=witness),
    (SELECT count(*) FROM jumia_order_private.native_oauth_notification_delivery d
      JOIN jumia_order_private.native_oauth_notification_attempt n ON n.attempt_id=d.attempt_id WHERE n.lease_id=witness),
    (SELECT count(*) FROM public.orders WHERE merchant_id=l.merchant_id),
    (SELECT count(*) FROM public.jumia_orders WHERE merchant_id=l.merchant_id),
    (SELECT count(*) FROM jumia_quota_private.slots)) INTO counts_after;
  ASSERT counts_after=counts_before,'finish created or mutated a distinct supply/delivery path';
  SELECT to_jsonb(s) INTO STRICT source_state FROM public.marketplace_integrations s WHERE s.id=l.integration_id;
  ASSERT source_state=old_source,'finish changed the legacy integration cursor or source';
  ASSERT (jumia_order_private.lock_native_oauth_order_lease(witness)).id IS NULL;
  ASSERT NOT jumia_order_private.native_oauth_order_notification_delivered(witness,first->>'orderId',(first->>'canonicalId')::uuid);
  ASSERT jumia_order_private.finish_native_oauth_order_window(witness,upper_at) IS TRUE;
  BEGIN
    UPDATE jumia_order_private.native_oauth_order_terminal SET evidence_sha256=evidence_sha256 WHERE lease_id=witness;
    RAISE EXCEPTION 'terminal evidence was not immutable';
  EXCEPTION WHEN check_violation THEN NULL; END;
  next_id:=pg_temp.native_finish_latest(witness,next_at);
  ASSERT EXISTS(SELECT FROM jumia_order_private.native_observation_use u WHERE u.lease_id=next_id
    AND u.prior_completed_lease_id=witness);
  ASSERT jumia_order_private.finish_native_oauth_order_window(witness,upper_at) IS TRUE,
    'opening a new window incorrectly advanced the retained anchor';
  ASSERT jumia_order_private.finish_native_oauth_order_window(next_id,next_at) IS TRUE,'genuine empty next window could not advance';
  ASSERT jumia_order_private.finish_native_oauth_order_window(witness,upper_at) IS FALSE,'stale terminal predecessor acknowledged';
  ASSERT jumia_order_private.finish_native_oauth_order_window(next_id,next_at) IS TRUE;
  ASSERT EXISTS(SELECT FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=l.integration_id
    AND c.completed_cursor=next_at AND c.completed_lease_id=next_id);

  FOREACH proc_oid IN ARRAY ARRAY['jumia_order_private.finish_native_oauth_order_window(uuid,timestamptz)'::regprocedure::oid,
    'jumia_order_private.lock_native_oauth_finish_members(uuid)'::regprocedure::oid] LOOP
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler',
      'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker','jumia_preflight_proof_writer',
      'jumia_preflight_credential_reader'] LOOP
      ASSERT NOT has_function_privilege(role_name,proc_oid,'EXECUTE');
      ASSERT NOT has_table_privilege(role_name,'jumia_order_private.native_oauth_order_terminal',
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
    END LOOP;
    ASSERT (SELECT NOT p.prosecdef FROM pg_proc p WHERE p.oid=proc_oid);
    ASSERT NOT EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
      WHERE p.oid=proc_oid AND acl.grantee=0 AND acl.privilege_type='EXECUTE');
  END LOOP;
  -- The provider ID and cache remain global collision fences. Reset this
  -- synthetic case before the independent dirty-effect fixtures reuse IDs.
  RAISE SQLSTATE 'P2050';
EXCEPTION WHEN SQLSTATE 'P2050' THEN NULL;
END $current_and_terminal$;

\ir jumia_native_oauth_order_finish_holds.inc.sql
ROLLBACK;
\endif
