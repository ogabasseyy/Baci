-- Dormant owner-only /shops authority. No route, signer, provider transport,
-- credential projection, or stock mutation routing proof.
BEGIN;
CREATE SCHEMA jumia_operational_private;

CREATE TABLE jumia_operational_private.observation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  scope jsonb NOT NULL CHECK (jsonb_typeof(scope)='object' AND octet_length(scope::text)<=2048),
  integration_stamp text NOT NULL,
  grant_stamp text NOT NULL,
  opened_ms bigint NOT NULL,
  permit_expires_ms bigint NOT NULL CHECK (permit_expires_ms>opened_ms AND permit_expires_ms<=opened_ms+15000),
  evidence jsonb CHECK (jsonb_typeof(evidence)='object' AND octet_length(evidence::text)<=4096)
);
CREATE INDEX jumia_operational_observation_merchant ON jumia_operational_private.observation(merchant_id);
ALTER TABLE jumia_operational_private.observation ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION jumia_operational_private.now_ms() RETURNS bigint
LANGUAGE sql VOLATILE SET search_path='' AS $$
  SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint
$$;

CREATE FUNCTION jumia_operational_private.guard_observation() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF OLD.evidence IS NOT NULL OR NEW.evidence IS NULL
      OR (to_jsonb(NEW)-'evidence') IS DISTINCT FROM (to_jsonb(OLD)-'evidence') THEN RAISE check_violation; END IF;
    RETURN NEW;
  ELSIF TG_OP='DELETE' AND (OLD.permit_expires_ms<=jumia_operational_private.now_ms()
    OR NOT EXISTS(SELECT FROM public.merchants WHERE id=OLD.merchant_id)) THEN
    RETURN OLD;
  END IF;
  RAISE check_violation;
END $$;
CREATE TRIGGER jumia_operational_guard_observation BEFORE UPDATE OR DELETE ON jumia_operational_private.observation
  FOR EACH ROW EXECUTE FUNCTION jumia_operational_private.guard_observation();
CREATE TRIGGER jumia_operational_no_truncate_observations BEFORE TRUNCATE ON jumia_operational_private.observation
  FOR EACH STATEMENT EXECUTE FUNCTION jumia_operational_private.guard_observation();

CREATE FUNCTION jumia_operational_private.market_key_valid(p_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  SELECT octet_length(p_key) BETWEEN 1 AND 256
    AND p_key=btrim(p_key,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
    AND lower(p_key COLLATE "C") NOT IN ('default','oauth')
$$;

-- Merchant -> exact integration -> SA grant or OAuth family edges and row.
-- No encryption, credential columns, or inference of a legacy grant's host.
CREATE FUNCTION jumia_operational_private.lock_scope(p_scope jsonb)
RETURNS TABLE(integration_stamp text,grant_stamp text,grant_expires_ms bigint,revision_at timestamptz)
LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  m uuid; i uuid; s uuid; g uuid; v bigint; env text; mode text; k text; country text;
  expected jsonb; expiry timestamptz; now_at timestamptz;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR jsonb_typeof(p_scope)<>'object'
    OR octet_length(p_scope::text)>2048 THEN RETURN; END IF;
  m:=(p_scope->>'merchantId')::uuid; i:=(p_scope->>'integrationId')::uuid; s:=(p_scope->>'shopId')::uuid;
  v:=(p_scope->>'grantRevision')::bigint; env:=p_scope->>'environment'; mode:=p_scope->>'connectionType';
  IF env IS NULL OR env COLLATE "C" NOT IN ('production','staging') OR v IS NULL OR v<=0 THEN RETURN; END IF;
  expected:=jsonb_build_object('merchantId',m,'integrationId',i,'shopId',s,'environment',env,
    'connectionType',mode,'grantRevision',v::text);
  IF mode COLLATE "C"='self_authorization' THEN
    g:=(p_scope->>'authorizationId')::uuid; country:=p_scope->>'countryCode'; k:=p_scope->>'marketplaceKey';
    IF country IS NULL OR country COLLATE "C" !~ '^[A-Z]{2}$' OR NOT (jumia_operational_private.market_key_valid(k) IS TRUE)
      THEN RETURN; END IF;
    expected:=expected||jsonb_build_object('authorizationId',g,'countryCode',country,'marketplaceKey',k);
  ELSIF mode COLLATE "C"='oauth' THEN
    g:=(p_scope->>'familyId')::uuid;
    expected:=expected||jsonb_build_object('familyId',g);
  ELSE RETURN;
  END IF;
  IF p_scope<>expected OR EXISTS(SELECT FROM unnest(ARRAY[m,i,s,g]) ref(id)
    WHERE id IS NULL OR id IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')) THEN RETURN; END IF;
  PERFORM 1 FROM public.merchants WHERE id=m FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;
  -- TRUNCATE/reinsert can reuse xmin, ctid and even the file in one
  -- transaction. The creation command ID also has to match.
  SELECT pg_relation_filenode(x.tableoid)::text||':'||x.xmin::text||':'||x.ctid::text||':'||x.cmin::text
    INTO integration_stamp FROM public.marketplace_integrations x
    WHERE x.id=i AND x.merchant_id=m AND x.platform='jumia' AND x.is_active
      AND x.shop_id COLLATE "C"=s::text AND x.connection_method COLLATE "C"=mode
      AND ((mode='oauth' AND x.jumia_authorization_id IS NULL)
        OR (mode='self_authorization' AND x.jumia_authorization_id=g
          AND x.country_code COLLATE "C"=country AND x.marketplace_key COLLATE "C"=k))
    FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;
  IF mode='self_authorization' THEN
    SELECT pg_relation_filenode(a.tableoid)::text||':'||a.xmin::text||':'||a.ctid::text||':'||a.cmin::text,a.token_expires_at
      INTO grant_stamp,expiry FROM public.jumia_authorizations a
      WHERE a.id=g AND a.merchant_id=m AND a.rotation_version=v FOR SHARE NOWAIT;
  ELSE
    IF NOT jumia_oauth_private.lock_member(g,m,env,i,s) THEN RETURN; END IF;
    SELECT pg_relation_filenode(f.tableoid)::text||':'||f.xmin::text||':'||f.ctid::text||':'||f.cmin::text,
      f.token_expires_at,f.revision_at
      INTO grant_stamp,expiry,revision_at
      FROM jumia_oauth_private.family f WHERE f.id=g AND f.merchant_id=m AND f.environment=env COLLATE "C"
      AND f.revision=v AND f.pending_claim_id IS NULL FOR SHARE NOWAIT;
  END IF;
  IF NOT FOUND THEN RETURN; END IF;
  now_at:=clock_timestamp();
  IF expiry IS NULL OR NOT isfinite(expiry) OR expiry<=now_at OR (revision_at IS NOT NULL AND revision_at>now_at)
    OR private.merchant_has_marketplace_sync_v1(m,now_at) IS NOT TRUE THEN RETURN; END IF;
  grant_expires_ms:=floor(extract(epoch FROM expiry)*1000)::bigint;
  RETURN NEXT;
EXCEPTION WHEN data_exception OR lock_not_available OR serialization_failure THEN RETURN;
END $$;

-- This only issues a local nonce and time fence. In the SA lane the requested
-- environment is an intent until the trusted exact-host observation is sealed.
CREATE FUNCTION jumia_operational_private.open_observation(p_scope jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE c record; at_ms bigint; deadline bigint; proof uuid;
BEGIN
  SELECT * INTO c FROM jumia_operational_private.lock_scope(p_scope);
  IF NOT FOUND THEN RETURN NULL; END IF;
  at_ms:=jumia_operational_private.now_ms(); deadline:=least(at_ms+15000,c.grant_expires_ms);
  IF deadline<=at_ms THEN RETURN NULL; END IF;
  INSERT INTO jumia_operational_private.observation(merchant_id,scope,integration_stamp,grant_stamp,opened_ms,permit_expires_ms)
    VALUES((p_scope->>'merchantId')::uuid,p_scope,c.integration_stamp,c.grant_stamp,at_ms,deadline) RETURNING id INTO proof;
  IF jumia_operational_private.now_ms() NOT BETWEEN at_ms AND deadline-1 THEN RAISE lock_not_available; END IF;
  RETURN jsonb_build_object('leaseId',proof,'expiresAt',deadline);
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN NULL;
END $$;

CREATE FUNCTION jumia_operational_private.valid_projection(p_value jsonb,p_scope jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path='' AS $$
DECLARE countries jsonb:=p_value->'orderCountries'; stock jsonb:=p_value->'stockMarketplace'; ordered jsonb;
BEGIN
  IF jsonb_typeof(countries) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(countries) NOT BETWEEN 1 AND 11 OR EXISTS(SELECT FROM jsonb_array_elements(countries) e(v)
    WHERE jsonb_typeof(v)<>'string' OR (v#>>'{}') COLLATE "C" NOT IN ('CI','DZ','EG','GH','KE','MA','NG','SN','TN','UG','ZA'))
    THEN RETURN false; END IF;
  SELECT jsonb_agg(k ORDER BY k COLLATE "C") INTO ordered
    FROM (SELECT DISTINCT value COLLATE "C" AS k FROM jsonb_array_elements_text(countries)) c;
  IF countries<>ordered OR (p_scope->>'connectionType'='self_authorization' AND countries<>jsonb_build_array(p_scope->>'countryCode'))
    THEN RETURN false; END IF;
  IF stock='null'::jsonb THEN RETURN true; END IF;
  RETURN (
    jsonb_typeof(stock)='object' AND stock ?& ARRAY['countryCode','marketplaceKey']
    AND stock-ARRAY['countryCode','marketplaceKey']='{}'::jsonb AND jsonb_typeof(stock->'countryCode')='string'
    AND countries=jsonb_build_array(stock->>'countryCode') AND jsonb_typeof(stock->'marketplaceKey')='string'
    AND jumia_operational_private.market_key_valid(stock->>'marketplaceKey')
    AND (p_scope->>'connectionType'='oauth' OR stock->'marketplaceKey'=p_scope->'marketplaceKey')
  ) IS TRUE;
END $$;

-- Accept only the fixed transport's exact, already authenticated result.
-- No generic body persistence or authority to call the provider is exposed.
CREATE FUNCTION jumia_operational_private.record_observation(p_evidence jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  keys constant text[]:=ARRAY['leaseId','scope','shopId','orderCountries','stockMarketplace','observedAt','expiresAt'];
  t jumia_operational_private.observation%ROWTYPE; c record; p_id uuid; at_ms bigint; seen bigint; expiry bigint;
BEGIN
  IF jsonb_typeof(p_evidence)<>'object' OR octet_length(p_evidence::text)>4096 OR NOT p_evidence ?& keys
    OR p_evidence-keys<>'{}'::jsonb OR jsonb_typeof(p_evidence->'observedAt')<>'number'
    OR jsonb_typeof(p_evidence->'expiresAt')<>'number' OR (p_evidence->>'observedAt') !~ '^[0-9]{1,15}$'
    OR (p_evidence->>'expiresAt') !~ '^[0-9]{1,15}$' THEN RETURN false; END IF;
  p_id:=(p_evidence->>'leaseId')::uuid; seen:=(p_evidence->>'observedAt')::bigint; expiry:=(p_evidence->>'expiresAt')::bigint;
  SELECT * INTO t FROM jumia_operational_private.observation WHERE id=p_id AND evidence IS NULL;
  IF NOT FOUND OR p_evidence->'leaseId'<>to_jsonb(t.id::text) OR p_evidence->'scope'<>t.scope
    OR p_evidence->'shopId'<>t.scope->'shopId' OR NOT jumia_operational_private.valid_projection(p_evidence,t.scope)
    THEN RETURN false; END IF;
  SELECT * INTO c FROM jumia_operational_private.lock_scope(t.scope);
  IF NOT FOUND OR c.integration_stamp<>t.integration_stamp OR c.grant_stamp<>t.grant_stamp THEN RETURN false; END IF;
  -- Ticket lock comes after source rows; both concurrent recorders only seal
  -- against the original snapshot, never against another recorder's result.
  PERFORM 1 FROM jumia_operational_private.observation WHERE id=p_id AND evidence IS NULL FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  at_ms:=jumia_operational_private.now_ms();
  IF seen<t.opened_ms OR at_ms<seen OR at_ms>=expiry OR expiry>least(t.permit_expires_ms,c.grant_expires_ms,seen+10000)
    OR (c.revision_at IS NOT NULL AND extract(epoch FROM c.revision_at)*1000>seen) THEN RETURN false; END IF;
  UPDATE jumia_operational_private.observation SET evidence=p_evidence WHERE id=p_id AND evidence IS NULL;
  IF NOT FOUND OR jumia_operational_private.now_ms() NOT BETWEEN at_ms AND expiry-1 THEN RAISE lock_not_available; END IF;
  RETURN true;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN false;
END $$;

-- Consume in the same transaction as protected composition, within the hard
-- expiry. This exact selected-shop evidence is not unscoped stock wire proof.
CREATE FUNCTION jumia_operational_private.read_observation(p_id uuid,p_scope jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE t jumia_operational_private.observation%ROWTYPE; c record; at_ms bigint; seen bigint; expiry bigint;
BEGIN
  SELECT * INTO t FROM jumia_operational_private.observation WHERE id=p_id AND scope=p_scope AND evidence IS NOT NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO c FROM jumia_operational_private.lock_scope(p_scope);
  IF NOT FOUND OR c.integration_stamp<>t.integration_stamp OR c.grant_stamp<>t.grant_stamp THEN RETURN NULL; END IF;
  PERFORM 1 FROM jumia_operational_private.observation WHERE id=p_id AND evidence=t.evidence FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  at_ms:=jumia_operational_private.now_ms();
  seen:=(t.evidence->>'observedAt')::bigint; expiry:=(t.evidence->>'expiresAt')::bigint;
  IF seen IS NULL OR expiry IS NULL OR at_ms<seen OR at_ms>=least(expiry,t.permit_expires_ms,c.grant_expires_ms)
    OR (c.revision_at IS NOT NULL AND extract(epoch FROM c.revision_at)*1000>seen) THEN RETURN NULL; END IF;
  RETURN t.evidence;
EXCEPTION WHEN data_exception OR lock_not_available THEN RETURN NULL;
END $$;

REVOKE ALL ON SCHEMA jumia_operational_private FROM PUBLIC,anon,authenticated,service_role,authenticator,
  jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,jumia_preflight_worker,
  jumia_preflight_proof_writer,jumia_preflight_credential_reader;
REVOKE ALL ON ALL TABLES IN SCHEMA jumia_operational_private FROM PUBLIC,anon,authenticated,service_role,authenticator,
  jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,jumia_preflight_worker,
  jumia_preflight_proof_writer,jumia_preflight_credential_reader;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA jumia_operational_private FROM PUBLIC,anon,authenticated,service_role,authenticator,
  jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,jumia_preflight_worker,
  jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMIT;
