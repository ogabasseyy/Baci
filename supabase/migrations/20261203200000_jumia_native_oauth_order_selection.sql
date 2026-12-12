-- Owner-only first open of a native OAuth window. No signer, provider read,
-- renewal, attestation, cache/import/delivery, or public issuer is added.
BEGIN;

-- Append the variant fields, leaving SA's original column positions and
-- constraints intact. Neither an SA ID nor a scalar country can stand in
-- for OAuth family authority. The family fence survives credential erasure.
ALTER TABLE jumia_order_private.lease
  ALTER COLUMN authorization_id DROP NOT NULL,
  ALTER COLUMN country_code DROP NOT NULL,
  ADD COLUMN oauth_family_id uuid REFERENCES jumia_oauth_private.family_fence(id),
  ADD COLUMN order_countries jsonb,
  ADD CONSTRAINT jumia_order_lease_exact_family CHECK ((
    (authorization_id IS NOT NULL AND country_code='NG' AND oauth_family_id IS NULL AND order_countries IS NULL)
    OR
    (authorization_id IS NULL AND country_code IS NULL AND oauth_family_id IS NOT NULL
      AND oauth_family_id NOT IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')
      AND marketplace_key='oauth' AND octet_length(shop_id)=36
      AND shop_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND shop_id NOT IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')
      AND work_window_id IS NOT NULL AND prior_cursor IS NOT NULL AND order_countries IS NOT NULL
      AND jumia_operational_private.valid_projection(
        jsonb_build_object('orderCountries',order_countries,'stockMarketplace',NULL),
        '{"connectionType":"oauth"}'::jsonb))
    ) IS TRUE);
CREATE INDEX jumia_order_lease_oauth_family_idx ON jumia_order_private.lease(oauth_family_id)
  WHERE oauth_family_id IS NOT NULL;

-- Keep valid signed SA/legacy checks unchanged. Require an existing exact SA
-- row now: an absent ID is not SA evidence, and a writer runs a later lookup.
-- If a legacy finish reached lock_scope for a linked OAuth lease, its denial
-- handler would mark that lease failed.
CREATE OR REPLACE FUNCTION jumia_order_private.allowed(p_op text,p_lease uuid,p_env text,p_order text) RETURNS boolean
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE c jsonb; h jsonb; t numeric:=extract(epoch FROM clock_timestamp());
BEGIN
  IF session_user<>'authenticator' OR current_setting('role')<>'jumia_order_scheduler'
    OR current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
    OR current_setting('request.method',true) COLLATE "C" IS DISTINCT FROM 'POST' THEN RETURN false; END IF;
  h:=coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}');
  IF jsonb_typeof(h) IS DISTINCT FROM 'object' OR EXISTS (SELECT FROM jsonb_each(h) x WHERE lower(x.key COLLATE "C")='prefer'
    AND (jsonb_typeof(x.value)<>'string' OR lower((x.value #>> '{}') COLLATE "C") ~ '(^|[^[:alnum:]_])tx([^[:alnum:]_]|$)')) THEN RETURN false; END IF;
  c:=current_setting('request.jwt.claims',true)::jsonb;
  RETURN (jsonb_typeof(c)='object' AND (c->>'role') COLLATE "C"='jumia_order_scheduler'
    AND (c->>'aud') COLLATE "C"='jumia-order-storage' AND (c->>'operation') COLLATE "C"=p_op
    AND (c->>'lease') COLLATE "C"=p_lease::text AND (c->>'environment') COLLATE "C"=p_env
    AND (p_op IN ('cache','notification_claim','notification_confirm') AND jsonb_typeof(c->'order_id')='string' AND (c->>'order_id') COLLATE "C"=p_order
      OR p_op='finish' AND NOT c ? 'order_id' AND p_order IS NULL)
    AND jsonb_typeof(c->'iat')='number' AND jsonb_typeof(c->'exp')='number'
    AND (c->>'iat') COLLATE "C" ~ '^[1-9][0-9]{0,10}$' AND (c->>'exp') COLLATE "C" ~ '^[1-9][0-9]{0,10}$'
    AND (c->>'iat')::numeric<=t AND (c->>'exp')::numeric>t AND (c->>'exp')::numeric-(c->>'iat')::numeric<=15
    AND EXISTS(SELECT FROM jumia_order_private.lease l WHERE l.id=p_lease AND l.environment=p_env COLLATE "C"
      AND l.authorization_id IS NOT NULL AND l.country_code='NG' AND l.oauth_family_id IS NULL AND l.order_countries IS NULL)
    AND (p_op='finish' OR NOT EXISTS(SELECT FROM jumia_order_private.lease l WHERE l.id=p_lease AND l.work_window_id IS NOT NULL)
      OR EXISTS(SELECT FROM jumia_order_private.lease l JOIN jumia_order_private.member m ON m.lease_id=l.id AND m.order_id=p_order
        JOIN jumia_order_private.work_cache_frame f ON f.window_id=l.work_window_id AND f.order_id=m.order_id
          AND f.cache_id=m.cache_id AND f.frame_digest=m.written_digest
        JOIN public.jumia_orders j ON j.id=f.cache_id AND j.xmin=m.cache_xmin
        WHERE l.id=p_lease AND l.environment=p_env
          AND f.tuple_stamp=pg_relation_filenode(j.tableoid)::text||':'||j.xmin::text||':'||j.ctid::text||':'||j.cmin::text
          AND f.stored_digest=jumia_order_private.work_cache_stored_digest(j)))) IS TRUE;
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;

CREATE FUNCTION jumia_order_private.open_native_oauth_order_selection(p_integration uuid,p_observation uuid,p_upper timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  selected_scope jsonb;
  c jumia_order_private.native_checkpoint;
  desired jumia_order_private.lease;
  persisted jumia_order_private.lease;
  observed record;
  rechecked record;
  lower_bound timestamptz;
  projected_config jsonb:='{}'::jsonb;
  selection jsonb;
  finished timestamptz;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
    OR NOT isfinite(p_upper) OR p_upper<>date_trunc('second',p_upper) THEN RETURN NULL; END IF;

  -- The nonce lookup supplies a candidate scope, not authority. 198000
  -- acquires the merchant/ordered source latch and pins the exact physical
  -- integration, current family, immutable enrollment and sealed nonce.
  SELECT o.scope INTO selected_scope FROM jumia_operational_private.observation o
    WHERE o.id=p_observation AND o.evidence IS NOT NULL
      AND o.merchant_id=(o.scope->>'merchantId')::uuid
      AND o.scope->'integrationId'=to_jsonb(p_integration)
      AND o.scope->>'connectionType'='oauth';
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO observed FROM jumia_order_private.read_native_oauth_order_observation(p_observation,selected_scope);
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT x.* INTO c FROM jumia_order_private.native_checkpoint x
    JOIN jumia_order_private.native_observation_use e ON e.observation_id=x.enrollment_observation_id
      AND e.lease_id IS NULL AND e.prior_completed_lease_id IS NULL
    WHERE x.integration_id=p_integration AND (x.scope-'grantRevision')=(selected_scope-'grantRevision')
      AND (selected_scope->>'grantRevision')::bigint>=(x.scope->>'grantRevision')::bigint
    FOR SHARE OF x,e NOWAIT;
  IF NOT FOUND OR EXISTS(SELECT FROM jumia_order_private.native_observation_use WHERE observation_id=p_observation)
    OR EXISTS(SELECT FROM jumia_order_private.work_window WHERE integration_id=p_integration
      AND finished_at IS NULL AND superseded_by IS NULL)
    OR EXISTS(SELECT FROM jumia_order_private.lease WHERE integration_id=p_integration AND state='open')
    THEN RETURN NULL; END IF;

  desired.id:=gen_random_uuid();
  desired.work_window_id:=desired.id;
  desired.merchant_id:=(selected_scope->>'merchantId')::uuid;
  desired.integration_id:=p_integration;
  desired.environment:=selected_scope->>'environment';
  desired.shop_id:=selected_scope->>'shopId';
  desired.marketplace_key:='oauth';
  desired.oauth_family_id:=(selected_scope->>'familyId')::uuid;
  desired.revision:=(selected_scope->>'grantRevision')::bigint;
  desired.order_countries:=observed.order_countries;
  desired.prior_cursor:=coalesce(c.completed_cursor,c.first_floor);
  desired.upper_cursor:=p_upper;
  desired.page_complete:=false;
  desired.state:='open';
  lower_bound:=greatest(c.first_floor,desired.prior_cursor-interval '10 minutes');

  -- Take xmin fields from the locked live sources, not from the receipt.
  -- A legacy scalar country is never copied; it doesn't identify this shop's
  -- order countries. A noncanonical local marketplace key holds.
  SELECT i.xmin,f.xmin,i.sync_config INTO desired.integration_xmin,desired.grant_xmin,desired.prior_config
    FROM public.marketplace_integrations i JOIN jumia_oauth_private.family f
      ON f.id=desired.oauth_family_id AND f.merchant_id=i.merchant_id AND f.revision=desired.revision
      AND f.environment=desired.environment
    WHERE i.id=p_integration AND i.merchant_id=desired.merchant_id AND i.platform='jumia' AND i.is_active
      AND i.shop_id COLLATE "C"=desired.shop_id AND i.connection_method='oauth'
      AND i.marketplace_key COLLATE "C"='oauth' AND i.jumia_authorization_id IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  desired.opened_at:=clock_timestamp();
  desired.expires_at:=observed.expires_at;
  IF p_upper>desired.opened_at OR p_upper<=desired.prior_cursor OR p_upper>desired.prior_cursor+interval '1 day'
    OR desired.opened_at>=desired.expires_at
    OR private.merchant_has_marketplace_sync_v1(desired.merchant_id,desired.opened_at) IS NOT TRUE THEN RETURN NULL; END IF;

  INSERT INTO jumia_order_private.work_window(id,integration_id,active_lease_id,lower_cursor)
    VALUES(desired.id,p_integration,desired.id,lower_bound);
  INSERT INTO jumia_order_private.lease(id,merchant_id,integration_id,authorization_id,environment,shop_id,marketplace_key,
    country_code,revision,integration_xmin,grant_xmin,prior_cursor,prior_config,upper_cursor,opened_at,expires_at,
    page_complete,state,work_window_id,oauth_family_id,order_countries)
    VALUES(desired.id,desired.merchant_id,p_integration,NULL,desired.environment,desired.shop_id,desired.marketplace_key,
      NULL,desired.revision,desired.integration_xmin,desired.grant_xmin,desired.prior_cursor,desired.prior_config,p_upper,
      desired.opened_at,desired.expires_at,false,'open',desired.id,desired.oauth_family_id,desired.order_countries);
  INSERT INTO jumia_order_private.native_observation_use(observation_id,lease_id,integration_stamp,grant_stamp,prior_completed_lease_id)
    VALUES(p_observation,desired.id,observed.integration_stamp,observed.grant_stamp,c.completed_lease_id);

  -- Re-read the durable descriptor, not INSERT input or an unrelated active
  -- lease. A denial after a provisional write must abort the whole issuance.
  SELECT x.* INTO persisted FROM jumia_order_private.lease x WHERE x.id=desired.id;
  IF NOT FOUND OR persisted IS DISTINCT FROM desired OR NOT EXISTS(
    SELECT FROM jumia_order_private.work_window w
      JOIN jumia_order_private.native_observation_use u ON u.lease_id=w.active_lease_id
      JOIN jumia_order_private.native_checkpoint x ON x.integration_id=w.integration_id
    WHERE w.id=persisted.work_window_id AND w.active_lease_id=persisted.id AND w.integration_id=p_integration
      AND w.lower_cursor=lower_bound AND w.finished_at IS NULL AND w.superseded_by IS NULL
      AND NOT w.manifest_attested AND w.verified_lease_id IS NULL AND w.overflow_reason IS NULL
      AND u.observation_id=p_observation AND u.integration_stamp=observed.integration_stamp
      AND u.grant_stamp=observed.grant_stamp AND u.prior_completed_lease_id IS NOT DISTINCT FROM c.completed_lease_id
      AND x IS NOT DISTINCT FROM c) THEN RAISE SQLSTATE 'PZ200'; END IF;
  SELECT * INTO rechecked FROM jumia_order_private.read_native_oauth_order_observation(p_observation,selected_scope);
  IF NOT FOUND OR rechecked.expires_at IS DISTINCT FROM persisted.expires_at
    OR rechecked.order_countries IS DISTINCT FROM persisted.order_countries
    OR rechecked.integration_stamp IS DISTINCT FROM observed.integration_stamp
    OR rechecked.grant_stamp IS DISTINCT FROM observed.grant_stamp THEN RAISE SQLSTATE 'PZ200'; END IF;

  IF persisted.prior_config ? 'orders' THEN
    IF persisted.prior_config->'orders' IS DISTINCT FROM 'true'::jsonb THEN RAISE SQLSTATE 'PZ200'; END IF;
    projected_config:=jsonb_build_object('orders',true);
  END IF;
  IF persisted.prior_config ? 'stock' THEN
    IF jsonb_typeof(persisted.prior_config->'stock') IS DISTINCT FROM 'boolean' THEN RAISE SQLSTATE 'PZ200'; END IF;
    projected_config:=projected_config||jsonb_build_object('stock',persisted.prior_config->'stock');
  END IF;
  selection:=jsonb_build_object(
    'windowId',persisted.work_window_id,'leaseId',persisted.id,'credentialVersion',persisted.revision::text,
    'priorCursor',to_char(persisted.prior_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'updatedAfter',to_char(lower_bound,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'checkpoint',to_char(persisted.upper_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'expiresAt',floor(extract(epoch FROM persisted.expires_at)*1000)::bigint,'environment',persisted.environment,
    'row',jsonb_build_object(
      'id',persisted.integration_id,'merchant_id',persisted.merchant_id,'shop_id',persisted.shop_id,
      'country_code',NULL,'marketplace_key',persisted.marketplace_key,
      'connection_method','oauth','jumia_authorization_id',NULL,
      'sync_config',projected_config,'platform','jumia','is_active',true),
    'oauthAuthority',jsonb_build_object('connectionType','oauth','shopId',persisted.shop_id,
      'familyId',persisted.oauth_family_id,'credentialVersion',persisted.revision::text,'orderCountries',persisted.order_countries));
  finished:=clock_timestamp();
  IF finished<persisted.opened_at OR finished>=persisted.expires_at
    OR private.merchant_has_marketplace_sync_v1(persisted.merchant_id,finished) IS NOT TRUE THEN RAISE SQLSTATE 'PZ200'; END IF;
  RETURN selection;
EXCEPTION WHEN SQLSTATE 'PZ200' OR data_exception OR integrity_constraint_violation OR lock_not_available OR serialization_failure
  THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION jumia_order_private.open_native_oauth_order_selection(uuid,uuid,timestamptz)
FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMENT ON FUNCTION jumia_order_private.open_native_oauth_order_selection(uuid,uuid,timestamptz) IS
  'Owner-only exact native OAuth order receipt; no existing signed writer can use this lease.';
COMMIT;
