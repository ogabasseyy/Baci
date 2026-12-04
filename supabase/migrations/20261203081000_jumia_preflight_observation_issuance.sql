-- Source only: the proof writer may open and consume exact observation
-- tickets. No signer, credential projection, provider request or worker entry.
CREATE TABLE jumia_pf.shops_observation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  begin_jti uuid NOT NULL UNIQUE,
  kind text COLLATE "C" NOT NULL CHECK (kind IN ('enrollment','accepted-proof')),
  target_id uuid NOT NULL,
  integration_id uuid NOT NULL,
  authorization_id uuid NOT NULL,
  environment text COLLATE "C" NOT NULL CHECK (environment IN ('production','staging')),
  scope jsonb NOT NULL CHECK (jsonb_typeof(scope)='object' AND octet_length(scope::text)<=2048),
  grant_revision bigint NOT NULL CHECK (grant_revision>0),
  opened_at timestamptz NOT NULL CHECK (isfinite(opened_at)),
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at) AND expires_at=opened_at+interval '30 seconds'),
  predecessor_id uuid,
  predecessor_expiry timestamptz,
  state text COLLATE "C" NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','invalidated','recorded')),
  CHECK ((predecessor_id IS NULL)=(predecessor_expiry IS NULL)),
  CHECK (predecessor_id IS NULL OR (kind='accepted-proof' AND predecessor_expiry<=opened_at))
);
CREATE INDEX jumia_pf_observation_live ON jumia_pf.shops_observation(kind,target_id,expires_at)
  WHERE state<>'invalidated';
CREATE INDEX jumia_pf_observation_grant ON jumia_pf.shops_observation(authorization_id) WHERE state='pending';
CREATE INDEX jumia_pf_observation_integration ON jumia_pf.shops_observation(integration_id) WHERE state='pending';

-- Internal immutable IDs, without writer-side FK locks or changes to R2's
-- batch lifecycle. The batch insert and anchor insert commit atomically.
CREATE TABLE jumia_pf.batch_connection_epoch (
  batch_id uuid PRIMARY KEY,
  epoch_id uuid NOT NULL
);
ALTER TABLE jumia_pf.shops_observation ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_pf.batch_connection_epoch ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON jumia_pf.shops_observation, jumia_pf.batch_connection_epoch
  FROM PUBLIC, anon, authenticated, service_role, authenticator, jumia_preflight_worker,
    jumia_quota_reserver, jumia_credential_loader, jumia_preflight_proof_writer;

CREATE FUNCTION jumia_pf.freeze_observation_evidence() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF TG_TABLE_NAME='batch_connection_epoch' OR TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Immutable Jumia observation evidence';
  END IF;
  IF (to_jsonb(OLD)-'state') IS DISTINCT FROM (to_jsonb(NEW)-'state')
    OR OLD.state<>'pending' OR NEW.state NOT IN ('recorded','invalidated') THEN
    RAISE EXCEPTION 'Immutable Jumia observation evidence';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER freeze_shops_observation BEFORE UPDATE OR DELETE ON jumia_pf.shops_observation
  FOR EACH ROW EXECUTE FUNCTION jumia_pf.freeze_observation_evidence();
CREATE TRIGGER freeze_batch_connection_epoch BEFORE UPDATE OR DELETE ON jumia_pf.batch_connection_epoch
  FOR EACH ROW EXECUTE FUNCTION jumia_pf.freeze_observation_evidence();

CREATE FUNCTION jumia_pf.invalidate_shops_observations() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_TABLE_NAME='jumia_authorizations' THEN
    UPDATE jumia_pf.shops_observation SET state='invalidated' WHERE authorization_id=OLD.id AND state='pending';
  ELSE
    UPDATE jumia_pf.shops_observation SET state='invalidated' WHERE integration_id=OLD.id AND state='pending';
  END IF;
  RETURN NULL;
END $$;
-- Every write, including no-op or lease-only writes, defeats pending evidence.
-- Run after existing epoch/destination invalidation; ticket locks come last.
CREATE TRIGGER invalidate_shops_observation_grant AFTER UPDATE OR DELETE ON public.jumia_authorizations
  FOR EACH ROW EXECUTE FUNCTION jumia_pf.invalidate_shops_observations();
CREATE TRIGGER invalidate_shops_observation_integration AFTER UPDATE OR DELETE ON public.marketplace_integrations
  FOR EACH ROW EXECUTE FUNCTION jumia_pf.invalidate_shops_observations();

CREATE FUNCTION jumia_pf.capture_batch_connection_epoch() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path='' AS $$
BEGIN
  -- R2 acceptance already holds the integration. Use a snapshot only: a
  -- pending grant invalidation can leave an inert anchor but never blocks here.
  INSERT INTO jumia_pf.batch_connection_epoch(batch_id,epoch_id)
    SELECT NEW.id,e.epoch_id FROM public.marketplace_integrations m
    JOIN jumia_pf.connection_epoch e ON e.integration_id=m.id AND e.merchant_id=m.merchant_id
      AND e.authorization_id=m.jumia_authorization_id AND NOT e.invalidated
    WHERE m.id=NEW.integration_id AND m.merchant_id=NEW.merchant_id AND m.platform='jumia'
      AND m.connection_method='self_authorization' AND m.is_active AND m.country_code COLLATE "C"='NG'
      AND e.shop_id=m.shop_id COLLATE "C" AND e.shop_id=NEW.jumia_shop_id COLLATE "C"
      AND e.business_client_code=m.marketplace_key COLLATE "C"
      AND e.business_client_code=NEW.business_client_code COLLATE "C" AND e.country_code=NEW.country_code COLLATE "C";
  RETURN NULL;
END $$;
CREATE TRIGGER capture_batch_connection_epoch AFTER INSERT ON public.jumia_product_export_batches
  FOR EACH ROW EXECUTE FUNCTION jumia_pf.capture_batch_connection_epoch();

CREATE FUNCTION jumia_pf.observation_identity_valid(p_identity text) RETURNS boolean LANGUAGE sql IMMUTABLE
SET search_path='' AS $$
  SELECT (octet_length(p_identity) BETWEEN 1 AND 256
    AND p_identity COLLATE "C" !~ '[[:cntrl:]]'
    AND p_identity=btrim(p_identity,
      U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
    AND lower(p_identity COLLATE "C") NOT IN ('default','oauth','unknown','null','undefined')) IS TRUE
$$;

CREATE FUNCTION jumia_pf.lock_observation_scope(p_kind text,p_environment text,p_target uuid)
RETURNS TABLE(scope jsonb,grant_revision bigint,grant_expiry timestamptz,accepted_at timestamptz)
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE m_id uuid; a_id uuid; shop text; client text;
BEGIN
  IF p_kind='accepted-proof' THEN
    -- Integration, batch, feeds, grant, epoch, destination, merchant/source
    -- and items are locked in the existing reader/stamp order. The immutable
    -- anchor augments, never replaces, proof_scope's temporal/source checks.
    scope:=jumia_pf.proof_scope(p_target,p_environment);
    IF scope IS NULL OR NOT EXISTS (SELECT FROM jumia_pf.batch_connection_epoch x
      WHERE x.batch_id=p_target AND x.epoch_id=(scope->>'epochId')::uuid) THEN RETURN; END IF;
    SELECT b.created_at INTO accepted_at FROM public.jumia_product_export_batches b WHERE b.id=p_target;
    m_id:=(scope->>'merchantId')::uuid;
    a_id:=(scope->>'authorizationId')::uuid;
    shop:=scope->>'shopId'; client:=scope->>'businessClientCode';
    SELECT a.rotation_version,a.token_expires_at INTO grant_revision,grant_expiry
      FROM public.jumia_authorizations a WHERE a.id=a_id AND a.merchant_id=m_id;
  ELSIF p_kind='enrollment' THEN
    SELECT m.merchant_id,m.jumia_authorization_id,m.shop_id,m.marketplace_key INTO m_id,a_id,shop,client
      FROM public.marketplace_integrations m WHERE m.id=p_target AND m.platform='jumia' AND m.is_active
        AND m.connection_method='self_authorization' AND m.country_code COLLATE "C"='NG' FOR UPDATE NOWAIT;
    IF NOT FOUND OR a_id IS NULL THEN RETURN; END IF;
    SELECT a.rotation_version,a.token_expires_at INTO grant_revision,grant_expiry
      FROM public.jumia_authorizations a WHERE a.id=a_id AND a.merchant_id=m_id FOR SHARE NOWAIT;
    IF NOT FOUND OR EXISTS (SELECT FROM jumia_pf.connection_epoch e WHERE e.integration_id=p_target
      AND NOT e.invalidated) THEN RETURN; END IF;
    PERFORM 1 FROM public.merchants WHERE id=m_id FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN; END IF;
    scope:=jsonb_build_object('integrationId',p_target,'merchantId',m_id,'authorizationId',a_id,
      'environment',p_environment,'origin',CASE p_environment WHEN 'production' THEN 'https://vendor-api.jumia.com'
        WHEN 'staging' THEN 'https://vendor-api-staging.jumia.com' END,
      'shopId',shop,'businessClientCode',client,'countryCode','NG');
  ELSE
    RETURN;
  END IF;
  IF NOT jumia_pf.observation_identity_valid(shop) OR NOT jumia_pf.observation_identity_valid(client)
    OR (grant_revision>0 AND isfinite(grant_expiry) AND grant_expiry>clock_timestamp()) IS NOT TRUE THEN RETURN; END IF;
  RETURN NEXT;
END $$;

CREATE FUNCTION public.begin_jumia_preflight_shops_observation(p_environment text,p_target_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  claims jsonb; purpose text:='begin-enrollment'; k text:='enrollment'; evidence record;
  d jumia_pf.destination%ROWTYPE; t timestamptz; expiry timestamptz; opened_id uuid; m_id uuid;
BEGIN
  -- After the canonical row locks, READ COMMITTED gives the live-slot query
  -- a fresh snapshot of the previous writer's commit. An older transaction
  -- snapshot could otherwise miss it despite serial integration/batch locks.
  IF current_setting('transaction_isolation')<>'read committed' THEN RETURN NULL; END IF;
  claims:=jumia_pf.proof_allowed(purpose,p_environment);
  IF claims IS NULL THEN
    purpose:='begin-accepted-proof'; k:='accepted-proof';
    claims:=jumia_pf.proof_allowed(purpose,p_environment);
  END IF;
  IF claims IS NULL OR p_target_id IS NULL OR claims->>'jumia_proof_target' IS DISTINCT FROM p_target_id::text
    OR EXISTS (SELECT FROM jumia_pf.shops_observation WHERE begin_jti=(claims->>'jti')::uuid) THEN RETURN NULL; END IF;
  SELECT * INTO evidence FROM jumia_pf.lock_observation_scope(k,p_environment,p_target_id);
  IF NOT FOUND THEN RETURN NULL; END IF;
  m_id:=(evidence.scope->>'merchantId')::uuid;
  t:=clock_timestamp(); expiry:=t+interval '30 seconds';
  IF k='accepted-proof' THEN
    IF NOT isfinite(evidence.accepted_at) OR t<evidence.accepted_at THEN RETURN NULL; END IF;
    SELECT * INTO d FROM jumia_pf.destination WHERE batch_id=p_target_id;
    IF FOUND AND jumia_pf.missed_first_acquisition(d,evidence.scope,t) IS NOT TRUE THEN RETURN NULL; END IF;
  END IF;
  -- Integration/batch row locks serialize both phases and this existence
  -- check. A recorded but unstamped result also owns the live window.
  IF EXISTS (SELECT FROM jumia_pf.shops_observation WHERE kind=k AND target_id=p_target_id
    AND state<>'invalidated' AND expires_at>t AND (state='pending' OR k='accepted-proof'))
    OR jumia_pf.proof_allowed(purpose,p_environment) IS DISTINCT FROM claims OR evidence.grant_expiry<=t
    OR private.merchant_has_marketplace_sync_v1(m_id,t) IS NOT TRUE THEN RETURN NULL; END IF;

  INSERT INTO jumia_pf.shops_observation(begin_jti,kind,target_id,integration_id,authorization_id,environment,
    scope,grant_revision,opened_at,expires_at,predecessor_id,predecessor_expiry)
    VALUES((claims->>'jti')::uuid,k,p_target_id,(evidence.scope->>'integrationId')::uuid,
      (evidence.scope->>'authorizationId')::uuid,p_environment,evidence.scope,evidence.grant_revision,
      t,expiry,d.proof_receipt_id,d.proof_expires_at)
    ON CONFLICT (begin_jti) DO NOTHING RETURNING id INTO opened_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF clock_timestamp()<t OR clock_timestamp()>=LEAST(expiry,evidence.grant_expiry)
    OR jumia_pf.proof_allowed(purpose,p_environment) IS DISTINCT FROM claims
    OR private.merchant_has_marketplace_sync_v1(m_id,clock_timestamp()) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN jsonb_build_object('observationId',opened_id,'kind',k,'scope',evidence.scope,
    'grantRevision',evidence.grant_revision::text,'openedAt',t,'expiresAt',expiry);
EXCEPTION WHEN lock_not_available OR data_exception THEN RETURN NULL;
END $$;

CREATE FUNCTION public.record_jumia_preflight_shops_observation(p_observation_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  env text; claims jsonb; purpose text:='observe-enrollment'; k text:='enrollment'; evidence record;
  o jumia_pf.shops_observation%ROWTYPE; d jumia_pf.destination%ROWTYPE;
  t timestamptz; result_id uuid:=gen_random_uuid(); m_id uuid;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN RETURN NULL; END IF;
  env:=current_setting('request.jwt.claims',true)::jsonb->>'jumia_proof_environment';
  claims:=jumia_pf.proof_allowed(purpose,env);
  IF claims IS NULL THEN
    purpose:='observe-accepted-proof'; k:='accepted-proof';
    claims:=jumia_pf.proof_allowed(purpose,env);
  END IF;
  IF claims IS NULL OR p_observation_id IS NULL OR claims->>'jti' IS DISTINCT FROM p_observation_id::text THEN RETURN NULL; END IF;
  -- Do not row-lock the ticket until after the canonical scope locks; the
  -- normal grant/integration writers invalidate pending tickets in that order.
  SELECT * INTO o FROM jumia_pf.shops_observation WHERE id=p_observation_id AND kind=k AND environment=env
    AND state='pending' AND expires_at>clock_timestamp();
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO evidence FROM jumia_pf.lock_observation_scope(k,env,o.target_id);
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO o FROM jumia_pf.shops_observation WHERE id=p_observation_id AND kind=k AND environment=env
    AND state='pending' FOR UPDATE NOWAIT;
  IF NOT FOUND OR o.scope IS DISTINCT FROM evidence.scope OR o.grant_revision IS DISTINCT FROM evidence.grant_revision THEN
    RETURN NULL;
  END IF;
  m_id:=(evidence.scope->>'merchantId')::uuid;
  t:=clock_timestamp();
  IF t<o.opened_at OR t>=LEAST(o.expires_at,evidence.grant_expiry)
    OR jumia_pf.proof_allowed(purpose,env) IS DISTINCT FROM claims
    OR private.merchant_has_marketplace_sync_v1(m_id,t) IS NOT TRUE THEN RETURN NULL; END IF;

  IF k='accepted-proof' THEN
    IF NOT isfinite(evidence.accepted_at) OR o.opened_at<evidence.accepted_at THEN RETURN NULL; END IF;
    SELECT * INTO d FROM jumia_pf.destination WHERE batch_id=o.target_id;
    IF FOUND THEN
      IF d.proof_receipt_id IS DISTINCT FROM o.predecessor_id OR d.proof_expires_at IS DISTINCT FROM o.predecessor_expiry
        OR o.opened_at<d.proof_expires_at OR jumia_pf.missed_first_acquisition(d,evidence.scope,t) IS NOT TRUE THEN
        RETURN NULL;
      END IF;
    ELSIF o.predecessor_id IS NOT NULL THEN
      RETURN NULL;
    END IF;
    INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
      VALUES(result_id,o.scope,o.opened_at,o.expires_at);
  ELSE
    INSERT INTO jumia_pf.connection_epoch(epoch_id,integration_id,authorization_id,merchant_id,environment,
      shop_id,business_client_code,country_code,established_at)
      VALUES(result_id,o.integration_id,o.authorization_id,m_id,env,o.scope->>'shopId',o.scope->>'businessClientCode','NG',t)
      ON CONFLICT (integration_id) WHERE NOT invalidated DO NOTHING;
    IF NOT FOUND THEN RAISE lock_not_available; END IF;
  END IF;
  UPDATE jumia_pf.shops_observation SET state='recorded' WHERE id=o.id AND state='pending';
  IF NOT FOUND OR clock_timestamp()<t OR clock_timestamp()>=LEAST(o.expires_at,evidence.grant_expiry)
    OR jumia_pf.proof_allowed(purpose,env) IS DISTINCT FROM claims
    OR private.merchant_has_marketplace_sync_v1(m_id,clock_timestamp()) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN result_id;
EXCEPTION WHEN lock_not_available OR data_exception THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION jumia_pf.freeze_observation_evidence(), jumia_pf.invalidate_shops_observations(),
  jumia_pf.capture_batch_connection_epoch(), jumia_pf.observation_identity_valid(text),
  jumia_pf.lock_observation_scope(text,text,uuid), public.begin_jumia_preflight_shops_observation(text,uuid),
  public.record_jumia_preflight_shops_observation(uuid)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, jumia_preflight_worker,
    jumia_quota_reserver, jumia_credential_loader, jumia_preflight_proof_writer;
GRANT EXECUTE ON FUNCTION public.begin_jumia_preflight_shops_observation(text,uuid),
  public.record_jumia_preflight_shops_observation(uuid) TO jumia_preflight_proof_writer;
