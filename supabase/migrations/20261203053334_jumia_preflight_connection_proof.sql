-- Disabled bootstrap. No production signer, enrollment, trusted receipt ingress,
-- scheduler or provider adapter. Old IDs and mutable merchant metadata are not proof.
CREATE ROLE jumia_preflight_proof_writer NOLOGIN NOINHERIT;
GRANT jumia_preflight_proof_writer TO authenticator WITH INHERIT FALSE, SET TRUE;
GRANT USAGE ON SCHEMA public TO jumia_preflight_proof_writer;

CREATE TABLE jumia_pf.connection_epoch (
  epoch_id uuid PRIMARY KEY,
  integration_id uuid NOT NULL,
  authorization_id uuid NOT NULL,
  merchant_id uuid NOT NULL,
  environment text COLLATE "C" NOT NULL CHECK (environment IN ('production','staging')),
  shop_id text COLLATE "C" NOT NULL CHECK (octet_length(shop_id) BETWEEN 1 AND 256),
  business_client_code text COLLATE "C" NOT NULL CHECK (octet_length(business_client_code) BETWEEN 1 AND 256),
  country_code text COLLATE "C" NOT NULL CHECK (country_code='NG'),
  established_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(established_at)),
  invalidated boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX jumia_pf_one_current_epoch ON jumia_pf.connection_epoch(integration_id) WHERE NOT invalidated;
CREATE INDEX jumia_pf_epoch_authorization ON jumia_pf.connection_epoch(authorization_id) WHERE NOT invalidated;

CREATE TABLE jumia_pf.proof_receipt (
  id uuid PRIMARY KEY,
  purpose text NOT NULL DEFAULT 'exact-shop-duplicate-preflight' CHECK (purpose='exact-shop-duplicate-preflight'),
  scope jsonb NOT NULL CHECK (jsonb_typeof(scope)='object' AND octet_length(scope::text)<=2048),
  observed_at timestamptz NOT NULL CHECK (isfinite(observed_at)),
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
  CHECK (expires_at>observed_at AND expires_at<=observed_at+interval '30 seconds')
);

ALTER TABLE jumia_pf.connection_epoch ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_pf.proof_receipt ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_pf.destination
  ADD COLUMN proof_receipt_id uuid UNIQUE REFERENCES jumia_pf.proof_receipt(id) ON DELETE RESTRICT,
  ADD COLUMN proof_expires_at timestamptz,
  ADD CONSTRAINT jumia_pf_proof_clock_pair CHECK ((proof_receipt_id IS NULL)=(proof_expires_at IS NULL));

REVOKE ALL ON SCHEMA jumia_pf FROM jumia_preflight_proof_writer;
REVOKE ALL ON ALL TABLES IN SCHEMA jumia_pf FROM PUBLIC, anon, authenticated, service_role,
  authenticator, jumia_preflight_worker, jumia_quota_reserver, jumia_credential_loader, jumia_preflight_proof_writer;

CREATE FUNCTION jumia_pf.freeze_connection_proof() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF TG_TABLE_NAME='destination' THEN
    IF (NEW.proof_receipt_id,NEW.proof_expires_at) IS DISTINCT FROM (OLD.proof_receipt_id,OLD.proof_expires_at) THEN
      RAISE EXCEPTION 'Immutable Jumia proof receipt';
    END IF;
    -- The 30s receipt also bounds the first acquisition; once acquired, the
    -- existing preflight worker owns traversal liveness and the rotation fence.
    IF NOT OLD.acquired AND NEW.acquired AND NEW.proof_expires_at<=clock_timestamp() THEN
      RAISE lock_not_available;
    END IF;
  ELSIF TG_TABLE_NAME='connection_epoch' THEN
    IF TG_OP='DELETE' OR (to_jsonb(OLD)-'invalidated') IS DISTINCT FROM (to_jsonb(NEW)-'invalidated')
      OR (OLD.invalidated AND NOT NEW.invalidated) THEN
      RAISE EXCEPTION 'Immutable Jumia connection epoch';
    END IF;
  ELSE
    RAISE EXCEPTION 'Immutable Jumia proof receipt';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER freeze_proof_epoch BEFORE UPDATE OR DELETE ON jumia_pf.connection_epoch
  FOR EACH ROW EXECUTE FUNCTION jumia_pf.freeze_connection_proof();
CREATE TRIGGER freeze_proof_receipt BEFORE UPDATE OR DELETE ON jumia_pf.proof_receipt
  FOR EACH ROW EXECUTE FUNCTION jumia_pf.freeze_connection_proof();
CREATE TRIGGER freeze_proof_launch BEFORE UPDATE ON jumia_pf.destination
  FOR EACH ROW EXECUTE FUNCTION jumia_pf.freeze_connection_proof();

CREATE FUNCTION jumia_pf.invalidate_connection_epoch() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_TABLE_NAME='jumia_authorizations' THEN
    -- Existing writers cannot distinguish routine refresh from replacement.
    -- Every update, including a same-value write, kills the old anchor.
    UPDATE jumia_pf.connection_epoch SET invalidated=true WHERE authorization_id=OLD.id AND NOT invalidated;
  ELSE
    UPDATE jumia_pf.connection_epoch SET invalidated=true WHERE integration_id=OLD.id AND NOT invalidated;
    -- Include any identity/credential-column operation missed by the previous
    -- destination trigger; never clear a spent proof on edit-away/edit-back.
    UPDATE jumia_pf.destination d SET invalidated=true
      FROM public.jumia_product_export_batches b
      WHERE b.id=d.batch_id AND b.integration_id=OLD.id AND NOT d.invalidated;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER invalidate_proof_epoch_grant AFTER UPDATE OR DELETE ON public.jumia_authorizations
  FOR EACH ROW EXECUTE FUNCTION jumia_pf.invalidate_connection_epoch();
CREATE TRIGGER invalidate_proof_epoch_integration AFTER UPDATE OF id,merchant_id,platform,jumia_authorization_id,
  connection_method,shop_id,marketplace_key,country_code,is_active,access_token,refresh_token,token_expires_at
  OR DELETE ON public.marketplace_integrations FOR EACH ROW EXECUTE FUNCTION jumia_pf.invalidate_connection_epoch();

CREATE FUNCTION jumia_pf.proof_allowed(p_context text,p_environment text) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE c jsonb; t numeric := extract(epoch FROM clock_timestamp());
BEGIN
  c:=current_setting('request.jwt.claims',true)::jsonb;
  IF (session_user='authenticator' AND current_setting('role')='jumia_preflight_proof_writer'
    AND c->>'role'='jumia_preflight_proof_writer' AND c->>'aud'='jumia-preflight-proof'
    AND c->>'jumia_proof_context'=p_context
    AND p_environment COLLATE "C" IN ('production','staging')
    AND (c->>'jumia_proof_environment') COLLATE "C"=p_environment
    AND c->>'jti' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    AND jsonb_typeof(c->'iat')='number' AND jsonb_typeof(c->'exp')='number'
    AND c->>'iat' ~ '^[0-9]{1,11}$' AND c->>'exp' ~ '^[0-9]{1,11}$'
    AND (c->>'iat')::numeric<=t AND (c->>'exp')::numeric>t
    AND (c->>'exp')::numeric-(c->>'iat')::numeric<=15) IS TRUE THEN
    RETURN c;
  END IF;
  RETURN NULL;
EXCEPTION WHEN data_exception THEN RETURN NULL;
END $$;

-- Shared reader/stamp scope. Mirror the R3 claim source predicates here without
-- invoking claim/reservation or trusting merchant-selected R2 request text.
-- Lock order agrees with workers: integration, batch, feeds, grant, destination,
-- merchant and source rows before protected items. No provider call under locks.
CREATE FUNCTION jumia_pf.proof_scope(p_batch uuid,p_environment text) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  b public.jumia_product_export_batches%ROWTYPE;
  e jumia_pf.connection_epoch%ROWTYPE;
  grant_id uuid;
  ids uuid[];
  item_count bigint;
  source_digest text;
BEGIN
  SELECT m.jumia_authorization_id INTO grant_id FROM public.marketplace_integrations m
    JOIN public.jumia_product_export_batches x ON x.integration_id=m.id AND x.merchant_id=m.merchant_id
    WHERE x.id=p_batch AND m.platform='jumia' AND m.is_active AND m.connection_method='self_authorization'
      AND m.shop_id COLLATE "C"=x.jumia_shop_id AND m.marketplace_key COLLATE "C"=x.business_client_code
      AND m.country_code='NG' FOR UPDATE OF m NOWAIT;
  IF grant_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO b FROM public.jumia_product_export_batches WHERE id=p_batch AND status='preflight'
    AND cancelled_items=0 AND total_items BETWEEN 1 AND 2000 FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.jumia_product_export_batch_feeds WHERE batch_id=p_batch ORDER BY id FOR UPDATE NOWAIT;
  IF FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.jumia_authorizations WHERE id=grant_id AND merchant_id=b.merchant_id FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO e FROM jumia_pf.connection_epoch WHERE NOT invalidated
    AND integration_id=b.integration_id AND merchant_id=b.merchant_id AND authorization_id=grant_id
    AND environment=p_environment AND shop_id=b.jumia_shop_id AND business_client_code=b.business_client_code
    AND country_code=b.country_code AND established_at<=b.created_at FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM jumia_pf.destination WHERE batch_id=p_batch FOR UPDATE NOWAIT;
  IF EXISTS (SELECT FROM jumia_pf.destination WHERE batch_id=p_batch AND (acquired OR invalidated)) THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.merchants WHERE id=b.merchant_id FOR SHARE NOWAIT;

  SELECT array_agg(DISTINCT source_product_id),count(*) INTO ids,item_count
    FROM (SELECT source_product_id FROM public.jumia_product_export_batch_items WHERE batch_id=p_batch LIMIT 2001) bounded;
  IF item_count<>b.total_items THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.products WHERE id=ANY(ids) ORDER BY id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.categories WHERE id=b.source_category_id OR id IN (
    SELECT category_id FROM public.products WHERE id=ANY(ids)
    UNION SELECT category_id FROM public.product_categories WHERE product_id=ANY(ids))
    ORDER BY id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.product_categories WHERE product_id=ANY(ids)
    ORDER BY product_id,category_id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.product_variants WHERE product_id=ANY(ids) ORDER BY product_id,id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.product_feed_images WHERE product_id=ANY(ids) ORDER BY product_id,id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.jumia_product_export_batch_items WHERE batch_id=p_batch ORDER BY id FOR UPDATE NOWAIT;
  IF EXISTS (SELECT FROM jumia_pf.reservation WHERE batch_id=p_batch) OR NOT EXISTS (
    SELECT FROM public.categories WHERE id=b.source_category_id AND merchant_id=b.merchant_id
      AND is_active AND lower(btrim(name))='gaming') THEN RETURN NULL; END IF;

  IF EXISTS (
    WITH sources AS MATERIALIZED (
      SELECT p.id,p.sku,p.has_variants,
        private.jumia_product_export_source_version_v1(b.merchant_id,p.id) AS digest,
        (SELECT v.sku FROM public.product_variants v WHERE v.product_id=p.id
          AND NOT v.is_inventory_anchor ORDER BY v.id LIMIT 1) AS first_sku
      FROM public.products p WHERE p.id=ANY(ids) AND p.merchant_id=b.merchant_id
        AND (SELECT coalesce(array_agg(v.id) FILTER (WHERE v.is_inventory_anchor),'{}'::uuid[])
          FROM public.product_variants v WHERE v.product_id=p.id)
          =CASE WHEN p.inventory_anchor_variant_id IS NULL THEN '{}'::uuid[] ELSE ARRAY[p.inventory_anchor_variant_id] END
        AND (p.category_id=b.source_category_id OR EXISTS (SELECT FROM public.product_categories c
          WHERE c.product_id=p.id AND c.category_id=b.source_category_id))
    )
    SELECT FROM public.jumia_product_export_batch_items i
    LEFT JOIN sources p ON p.id=i.product_id
    LEFT JOIN public.product_variants v ON v.id=i.variant_id AND v.product_id=p.id
      AND v.merchant_id=b.merchant_id AND NOT v.is_inventory_anchor
    WHERE i.batch_id=p_batch AND (i.merchant_id<>b.merchant_id OR i.submission_status<>'queued'
      OR i.batch_feed_id IS NOT NULL OR i.duplicate_check_status<>'queued' OR i.preflight_claim_generation<>0
      OR i.preflight_claim_token IS NOT NULL OR i.preflight_claim_deadline IS NOT NULL
      OR i.source_product_id IS DISTINCT FROM p.id OR i.source_variant_id IS DISTINCT FROM v.id
      OR i.variant_id IS DISTINCT FROM v.id OR i.source_version IS DISTINCT FROM p.digest
      OR p.has_variants IS DISTINCT FROM (v.id IS NOT NULL) OR (v.id IS NULL AND p.first_sku IS NOT NULL)
      OR i.seller_sku COLLATE "C" IS DISTINCT FROM (CASE WHEN v.id IS NULL THEN p.sku ELSE v.sku END)
      OR i.parent_sku COLLATE "C" IS DISTINCT FROM (CASE WHEN v.id IS NULL THEN p.sku ELSE p.first_sku END)
      OR i.seller_sku<>btrim(i.seller_sku,
        U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
      OR octet_length(i.seller_sku)>512 OR i.mapping_intent<>'{}'::jsonb
      OR EXISTS (SELECT FROM public.jumia_product_mappings m WHERE m.jumia_shop_id=b.jumia_shop_id
        AND (nullif(btrim(m.jumia_seller_sku),'') IS NULL OR m.jumia_seller_sku=i.seller_sku OR m.jumia_sku=i.seller_sku)))
  ) OR private.merchant_has_marketplace_sync_v1(b.merchant_id,clock_timestamp()) IS NOT TRUE THEN RETURN NULL; END IF;

  SELECT encode(sha256(convert_to(jsonb_agg(jsonb_build_array(i.id,i.source_product_id,i.source_variant_id,
    i.source_version,i.parent_sku,i.seller_sku,i.jumia_category_code) ORDER BY i.id)::text,'UTF8')),'hex')
    INTO source_digest FROM public.jumia_product_export_batch_items i WHERE i.batch_id=p_batch;
  RETURN jsonb_build_object('batchId',b.id,'merchantId',b.merchant_id,'integrationId',b.integration_id,
    'authorizationId',grant_id,'epochId',e.epoch_id,'environment',e.environment,
    'origin',CASE e.environment WHEN 'production' THEN 'https://vendor-api.jumia.com'
      WHEN 'staging' THEN 'https://vendor-api-staging.jumia.com' END,
    'shopId',b.jumia_shop_id,'businessClientCode',b.business_client_code,'countryCode',b.country_code,
    'requestFingerprint',b.request_fingerprint,'sourceDigest',source_digest);
END $$;

CREATE FUNCTION public.read_jumia_preflight_proof_candidate(p_environment text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE k uuid; scope jsonb;
BEGIN
  IF jumia_pf.proof_allowed('read-candidate',p_environment) IS NULL THEN RETURN NULL; END IF;
  FOR k IN SELECT b.id FROM public.jumia_product_export_batches b
    JOIN jumia_pf.connection_epoch e ON e.integration_id=b.integration_id AND e.merchant_id=b.merchant_id
      AND NOT e.invalidated AND e.environment=p_environment AND e.established_at<=b.created_at
    WHERE b.status='preflight' AND NOT EXISTS (SELECT FROM jumia_pf.destination d WHERE d.batch_id=b.id)
    ORDER BY random() LIMIT 8
  LOOP
    BEGIN
      scope:=jumia_pf.proof_scope(k,p_environment);
      IF scope IS NOT NULL AND NOT EXISTS (SELECT FROM jumia_pf.destination WHERE batch_id=k)
        AND private.merchant_has_marketplace_sync_v1((scope->>'merchantId')::uuid,clock_timestamp()) IS TRUE
        AND jumia_pf.proof_allowed('read-candidate',p_environment) IS NOT NULL THEN RETURN scope; END IF;
      -- Do not hold locks on rejected candidates for the rest of this call.
      RAISE lock_not_available;
    EXCEPTION WHEN lock_not_available THEN CONTINUE;
    END;
  END LOOP;
  RETURN NULL;
END $$;

CREATE FUNCTION public.stamp_jumia_preflight_proof(p_receipt_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  c jsonb;
  env text;
  k uuid;
  scope jsonb;
  r jumia_pf.proof_receipt%ROWTYPE;
  d jumia_pf.destination%ROWTYPE;
  accepted_at timestamptz;
  t timestamptz;
BEGIN
  env:=current_setting('request.jwt.claims',true)::jsonb->>'jumia_proof_environment';
  c:=jumia_pf.proof_allowed('stamp-receipt',env);
  IF c IS NULL OR p_receipt_id IS NULL OR c->>'jti' IS DISTINCT FROM p_receipt_id::text
    OR (c->>'jumia_proof_batch' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') IS NOT TRUE THEN RETURN false; END IF;
  k:=(c->>'jumia_proof_batch')::uuid;
  scope:=jumia_pf.proof_scope(k,env);
  IF scope IS NULL THEN RETURN false; END IF;
  SELECT * INTO r FROM jumia_pf.proof_receipt WHERE id=p_receipt_id AND purpose='exact-shop-duplicate-preflight'
    FOR SHARE NOWAIT;
  IF NOT FOUND OR r.scope IS DISTINCT FROM scope THEN RETURN false; END IF;
  SELECT b.created_at INTO accepted_at FROM public.jumia_product_export_batches b WHERE b.id=k;
  t:=clock_timestamp();
  IF r.observed_at<accepted_at OR r.observed_at>t OR r.expires_at<=t
    OR private.merchant_has_marketplace_sync_v1((scope->>'merchantId')::uuid,t) IS NOT TRUE
    OR jumia_pf.proof_allowed('stamp-receipt',env) IS NULL THEN RETURN false; END IF;
  SELECT * INTO d FROM jumia_pf.destination WHERE batch_id=k;
  IF FOUND THEN
    RETURN d.proof_receipt_id IS NOT DISTINCT FROM r.id AND d.proof_expires_at IS NOT DISTINCT FROM r.expires_at;
  END IF;
  INSERT INTO jumia_pf.destination(batch_id,environment,authorization_id,proof_receipt_id,proof_expires_at)
    VALUES(k,env,(scope->>'authorizationId')::uuid,r.id,r.expires_at);
  -- FK/index or trigger work can take time. Expiry or lost entitlement rolls
  -- back the insertion, not just its return value.
  t:=clock_timestamp();
  IF r.expires_at<=t OR jumia_pf.proof_allowed('stamp-receipt',env) IS NULL
    OR private.merchant_has_marketplace_sync_v1((scope->>'merchantId')::uuid,t) IS NOT TRUE THEN
    RAISE lock_not_available;
  END IF;
  RETURN true;
EXCEPTION WHEN lock_not_available OR data_exception THEN RETURN false;
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA jumia_pf FROM PUBLIC, anon, authenticated, service_role,
  authenticator, jumia_preflight_worker, jumia_quota_reserver, jumia_credential_loader, jumia_preflight_proof_writer;
REVOKE ALL ON FUNCTION public.read_jumia_preflight_proof_candidate(text), public.stamp_jumia_preflight_proof(uuid)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, jumia_preflight_worker,
  jumia_quota_reserver, jumia_credential_loader;
GRANT EXECUTE ON FUNCTION public.read_jumia_preflight_proof_candidate(text), public.stamp_jumia_preflight_proof(uuid)
  TO jumia_preflight_proof_writer;
