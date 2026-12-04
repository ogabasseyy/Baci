CREATE TEMP SEQUENCE oauth_checkpoint_expiry_trigger_entries;
CREATE TEMP SEQUENCE oauth_checkpoint_plan_trigger_entries;
CREATE FUNCTION pg_temp.expire_during_oauth_checkpoint() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE m uuid; plan_deadline timestamptz; proof_deadline timestamptz;
BEGIN
  IF current_setting('app.test_expire_oauth_checkpoint',true)='on' THEN
    PERFORM nextval('pg_temp.oauth_checkpoint_expiry_trigger_entries');
    ASSERT EXISTS(SELECT FROM jumia_order_private.native_observation_use
      WHERE observation_id=NEW.enrollment_observation_id),'fixture did not reach checkpoint insert after nonce consumption';
    PERFORM pg_sleep_until(to_timestamp((o.evidence->>'expiresAt')::double precision/1000)+interval '5 milliseconds')
      FROM jumia_operational_private.observation o WHERE o.id=NEW.enrollment_observation_id;
  ELSIF current_setting('app.test_expire_oauth_checkpoint',true)='plan' THEN
    m:=(NEW.scope->>'merchantId')::uuid;
    SELECT x.plan_expires_at INTO STRICT plan_deadline FROM public.merchants x WHERE x.id=m;
    SELECT to_timestamp((o.evidence->>'expiresAt')::double precision/1000) INTO STRICT proof_deadline
      FROM jumia_operational_private.observation o WHERE o.id=NEW.enrollment_observation_id;
    ASSERT EXISTS(SELECT FROM jumia_order_private.native_observation_use
      WHERE observation_id=NEW.enrollment_observation_id),'fixture did not reach plan expiry after nonce insertion';
    ASSERT EXISTS(SELECT FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=NEW.integration_id),
      'fixture did not reach plan expiry after checkpoint insertion';
    ASSERT private.merchant_has_marketplace_sync_v1(m,clock_timestamp()) AND plan_deadline<proof_deadline,
      'fixture plan was not live at checkpoint insert or did not expire before sealed proof';
    PERFORM nextval('pg_temp.oauth_checkpoint_plan_trigger_entries');
    PERFORM pg_sleep_until(plan_deadline+interval '5 milliseconds');
    ASSERT NOT private.merchant_has_marketplace_sync_v1(m,clock_timestamp()) AND clock_timestamp()<proof_deadline,
      'fixture did not cross only the entitlement deadline';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER z_test_expire_oauth_checkpoint AFTER INSERT ON jumia_order_private.native_checkpoint
  FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_during_oauth_checkpoint();

CREATE FUNCTION pg_temp.oauth_checkpoint_enrolled_scope() RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE scope jsonb:=pg_temp.oauth_checkpoint_scope();
BEGIN
  ASSERT jumia_order_private.record_native_oauth_order_authority(pg_temp.oauth_checkpoint_proof(scope),scope);
  RETURN scope;
END $$;

DO $plan_expiry$
DECLARE scope jsonb:=pg_temp.oauth_checkpoint_enrolled_scope();
  proof uuid:=pg_temp.oauth_checkpoint_proof(scope);
  m uuid:=(scope->>'merchantId')::uuid; i uuid:=(scope->>'integrationId')::uuid;
  floor_at constant timestamptz:='2004-01-01T12:34:56Z';
  enrolled boolean;
BEGIN
  UPDATE public.merchants SET plan_expires_at=clock_timestamp()+interval '1 second' WHERE id=m;
  ASSERT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,scope));
  PERFORM set_config('app.test_expire_oauth_checkpoint','plan',true);
  enrolled:=jumia_order_private.enroll_native_oauth_order_checkpoint(scope,proof,floor_at);
  PERFORM set_config('app.test_expire_oauth_checkpoint','off',true);
  ASSERT (SELECT is_called AND last_value=1 FROM pg_temp.oauth_checkpoint_plan_trigger_entries),
    'checkpoint never reached its post-insert plan expiry trigger';
  ASSERT enrolled IS FALSE,'checkpoint consumed still-sealed proof after the merchant plan expired during insertion';
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_observation_use WHERE observation_id=proof);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_checkpoint WHERE integration_id=i);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,scope));
  UPDATE public.merchants SET plan_expires_at=NULL WHERE id=m;
  ASSERT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,proof,floor_at),
    'expiry rollback did not leave the exact nonce reusable after re-entitlement';
END $plan_expiry$;

DO $replacements$
DECLARE
  rewritten jsonb:=pg_temp.oauth_checkpoint_enrolled_scope();
  disabled jsonb:=pg_temp.oauth_checkpoint_enrolled_scope();
  restamped jsonb:=pg_temp.oauth_checkpoint_enrolled_scope();
  unconfirmed jsonb:=pg_temp.oauth_checkpoint_enrolled_scope()||'{"grantRevision":"2"}';
  rebound jsonb:=pg_temp.oauth_checkpoint_enrolled_scope();
  e uuid:=gen_random_uuid(); replacement uuid:=gen_random_uuid(); fresh uuid; sampled timestamptz;
  m uuid:=(rebound->>'merchantId')::uuid; i uuid:=(rebound->>'integrationId')::uuid; s uuid:=(rebound->>'shopId')::uuid;
  binding bytea:=sha256('synthetic checkpoint binding'::bytea);
  envelope bytea:=sha256('synthetic checkpoint envelope'::bytea);
BEGIN
  -- Use separate sources: even rolling back a write to a row created in this
  -- transaction can change its physical cmin stamp in the current session.
  UPDATE public.marketplace_integrations SET sync_error=sync_error WHERE id=(rewritten->>'integrationId')::uuid;
  fresh:=pg_temp.oauth_checkpoint_proof(rewritten);
  ASSERT jumia_operational_private.read_observation(fresh,rewritten) IS NOT NULL;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(fresh,rewritten));

  UPDATE public.marketplace_integrations SET sync_config='{"orders":false}' WHERE id=(disabled->>'integrationId')::uuid;
  fresh:=pg_temp.oauth_checkpoint_proof(disabled);
  ASSERT jumia_operational_private.read_observation(fresh,disabled) IS NOT NULL;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(fresh,disabled));

  UPDATE jumia_oauth_private.family SET revision=revision WHERE id=(restamped->>'familyId')::uuid;
  fresh:=pg_temp.oauth_checkpoint_proof(restamped);
  ASSERT jumia_operational_private.read_observation(fresh,restamped) IS NOT NULL;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(fresh,restamped));

  UPDATE jumia_oauth_private.family SET revision=2,revision_at=clock_timestamp() WHERE id=(unconfirmed->>'familyId')::uuid;
  fresh:=pg_temp.oauth_checkpoint_proof(unconfirmed);
  ASSERT jumia_operational_private.read_observation(fresh,unconfirmed) IS NOT NULL;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(fresh,unconfirmed)),
    'higher revision without 172000 confirmed refresh was trusted';

  -- Owner-only fixture handover, followed by a real 172000 enrollment with
  -- the same synthetic sealed bytes. Byte equality never preserves identity.
  DELETE FROM jumia_oauth_private.membership WHERE integration_id=i;
  sampled:=clock_timestamp();
  INSERT INTO jumia_oauth_private.verified_exchange(id,family_id,merchant_id,environment,client_binding,shop_count,
    sealed_sha256,verified_at,expires_at,token_expires_at)
    VALUES(e,replacement,m,'production',binding,1,sha256(envelope),sampled,sampled+interval '20 seconds',sampled+interval '1 hour');
  INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(e,i,s);
  ASSERT jumia_oauth_private.enroll_family(e,m,'production',binding,envelope)=replacement;
  rebound:=rebound||jsonb_build_object('familyId',replacement);
  fresh:=pg_temp.oauth_checkpoint_proof(rebound);
  ASSERT jumia_operational_private.read_observation(fresh,rebound) IS NOT NULL;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(fresh,rebound)),
    'new family with the same byte envelope incorrectly inherited native evidence';
END $replacements$;
