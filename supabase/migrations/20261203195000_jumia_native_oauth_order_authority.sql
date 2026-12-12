-- Historical enrollment only. This neither issues order work nor changes any
-- existing operation. Future issuance must read fresh sealed operational proof
-- and repeat the current source, family, order enablement and sibling checks.
BEGIN;

-- Keep opaque observation and integration IDs even if the original proof
-- expires and is purged, the source is removed, or the family rotates.
CREATE TABLE jumia_order_private.native_oauth_order_authority (
  integration_id uuid PRIMARY KEY,
  observation_id uuid NOT NULL UNIQUE,
  scope jsonb NOT NULL CHECK ((jsonb_typeof(scope)='object' AND octet_length(scope::text)<=2048
    AND scope->>'connectionType'='oauth' AND scope->'integrationId'=to_jsonb(integration_id)) IS TRUE),
  order_countries jsonb NOT NULL CHECK (jsonb_typeof(order_countries)='array'
    AND jsonb_array_length(order_countries) BETWEEN 1 AND 11),
  integration_stamp text NOT NULL,
  grant_stamp text NOT NULL,
  observed_at_ms bigint NOT NULL,
  proof_expires_at_ms bigint NOT NULL,
  enrolled_at_ms bigint NOT NULL CHECK (enrolled_at_ms>=observed_at_ms AND enrolled_at_ms<proof_expires_at_ms)
);
ALTER TABLE jumia_order_private.native_oauth_order_authority ENABLE ROW LEVEL SECURITY;
CREATE POLICY jumia_native_oauth_order_authority_owner_only ON jumia_order_private.native_oauth_order_authority
  AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE TRIGGER jumia_guard_native_oauth_order_authority BEFORE UPDATE OR DELETE ON jumia_order_private.native_oauth_order_authority
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER jumia_no_truncate_native_oauth_order_authority BEFORE TRUNCATE ON jumia_order_private.native_oauth_order_authority
  FOR EACH STATEMENT EXECUTE FUNCTION jumia_order_private.guard_native_coverage();

CREATE FUNCTION jumia_order_private.record_native_oauth_order_authority(p_observation uuid,p_scope jsonb)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  m uuid; i uuid; shop text; proof jsonb; source_stamp text; family_stamp text;
  observed_ms bigint; expires_ms bigint; enrolled_ms bigint;
BEGIN
  IF p_observation IS NULL OR jsonb_typeof(p_scope) IS DISTINCT FROM 'object'
    OR octet_length(p_scope::text)>2048 OR p_scope->>'connectionType' IS DISTINCT FROM 'oauth'
    OR current_setting('transaction_isolation')<>'read committed' THEN RETURN false; END IF;
  m:=(p_scope->>'merchantId')::uuid;
  IF jumia_order_private.lock_order_source_rows(m) IS NOT TRUE THEN RETURN false; END IF;

  -- 183000 validates the entire exact scope and pins both physical sources
  -- and the sealed observation after the merchant/ordered integration latch.
  proof:=jumia_operational_private.read_observation(p_observation,p_scope);
  IF proof IS NULL THEN RETURN false; END IF;
  i:=(p_scope->>'integrationId')::uuid; shop:=p_scope->>'shopId';
  PERFORM FROM public.marketplace_integrations x WHERE x.id=i AND x.merchant_id=m
    AND jsonb_typeof(x.sync_config)='object'
    AND (NOT x.sync_config ? 'orders' OR x.sync_config->'orders'='true'::jsonb);
  IF NOT FOUND THEN RETURN false; END IF;
  -- Order listing identifies the shop, not the sibling's grant or local
  -- country/default settings. Trim legacy sibling IDs as OAuth persistence does;
  -- normalize only this deny check, never the exact selected proof scope.
  IF EXISTS(SELECT FROM public.marketplace_integrations x WHERE x.merchant_id=m AND x.id<>i
    AND x.platform='jumia' AND x.is_active AND lower(btrim(x.shop_id) COLLATE "C")=shop COLLATE "C") THEN RETURN false; END IF;

  SELECT o.integration_stamp,o.grant_stamp INTO source_stamp,family_stamp
    FROM jumia_operational_private.observation o WHERE o.id=p_observation AND o.scope=p_scope AND o.evidence=proof;
  IF NOT FOUND THEN RETURN false; END IF;
  observed_ms:=(proof->>'observedAt')::bigint; expires_ms:=(proof->>'expiresAt')::bigint;
  enrolled_ms:=jumia_operational_private.now_ms();
  IF enrolled_ms NOT BETWEEN observed_ms AND expires_ms-1 THEN RETURN false; END IF;
  INSERT INTO jumia_order_private.native_oauth_order_authority(integration_id,observation_id,scope,order_countries,
    integration_stamp,grant_stamp,observed_at_ms,proof_expires_at_ms,enrolled_at_ms)
    VALUES(i,p_observation,p_scope,proof->'orderCountries',source_stamp,family_stamp,observed_ms,expires_ms,enrolled_ms)
    ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  -- Abort the INSERT as well if time elapsed while inserting, rather than
  -- returning a denied result with a persisted receipt.
  IF jumia_operational_private.now_ms() NOT BETWEEN enrolled_ms AND expires_ms-1 THEN RAISE lock_not_available; END IF;
  RETURN true;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available OR serialization_failure THEN RETURN false;
END $$;

REVOKE ALL ON TABLE jumia_order_private.native_oauth_order_authority
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
REVOKE ALL ON FUNCTION jumia_order_private.record_native_oauth_order_authority(uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMENT ON TABLE jumia_order_private.native_oauth_order_authority IS
  'Immutable historical OAuth order enrollment receipt; never current evidence or dispatch authority.';
COMMIT;
