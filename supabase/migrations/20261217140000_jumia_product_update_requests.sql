-- R6: immutable single-listing intents and remote mutation exclusion. This
-- migration does not install a worker role, transport, or runtime entry point.
BEGIN;

CREATE TABLE public.jumia_product_update_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE RESTRICT,
  integration_id uuid NOT NULL REFERENCES public.marketplace_integrations(id) ON DELETE RESTRICT,
  original_mapping_id uuid NOT NULL,
  mapping_id uuid REFERENCES public.jumia_product_mappings(id) ON DELETE SET NULL,
  batch_id uuid NOT NULL,
  batch_item_id uuid NOT NULL,
  source_product_id uuid NOT NULL,
  source_variant_id uuid,
  idempotency_key text COLLATE "C" NOT NULL
    CHECK (char_length(idempotency_key) BETWEEN 8 AND 200 AND btrim(idempotency_key)=idempotency_key),
  environment text COLLATE "C" NOT NULL CHECK (environment IN ('production','staging')),
  shop_id text COLLATE "C" NOT NULL,
  seller_sku text COLLATE "C" NOT NULL,
  parent_sku text COLLATE "C" NOT NULL,
  variation text COLLATE "C" NOT NULL,
  business_client_code text COLLATE "C" NOT NULL,
  country_code text COLLATE "C" NOT NULL CHECK (country_code='NG'),
  provider_product_id uuid NOT NULL,
  provider_variation_id uuid NOT NULL,
  operation text COLLATE "C" NOT NULL CHECK (operation IN ('price','stock')),
  status text COLLATE "C" NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','submitting','processing','confirmed','failed','submission_unknown','cancelled')),
  attempt_token uuid UNIQUE,
  attempt_xid xid8,
  first_attempted_at timestamptz,
  dispatch_before timestamptz,
  source_digest text COLLATE "C" CHECK (source_digest ~ '^[a-f0-9]{64}$'),
  canonical_value numeric,
  claimed_authorization_id uuid,
  claimed_grant_revision bigint CHECK (claimed_grant_revision>0),
  feed_id uuid,
  safe_error text COLLATE "C" CHECK (safe_error IN ('connection_changed','source_missing','expired')),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  queue_expires_at timestamptz NOT NULL DEFAULT statement_timestamp()+interval '30 minutes',
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (merchant_id,idempotency_key),
  UNIQUE (environment,feed_id),
  FOREIGN KEY (batch_item_id,batch_id,merchant_id,seller_sku)
    REFERENCES public.jumia_product_export_batch_items(id,batch_id,merchant_id,seller_sku) ON DELETE RESTRICT,
  CHECK (mapping_id IS NULL OR mapping_id=original_mapping_id),
  CHECK ((attempt_token IS NULL)=(first_attempted_at IS NULL)
    AND (attempt_token IS NULL)=(attempt_xid IS NULL) AND (attempt_token IS NULL)=(dispatch_before IS NULL)
    AND (attempt_token IS NULL)=(source_digest IS NULL) AND (attempt_token IS NULL)=(canonical_value IS NULL)
    AND (attempt_token IS NULL)=(claimed_authorization_id IS NULL)
    AND (attempt_token IS NULL)=(claimed_grant_revision IS NULL)),
  CHECK (attempt_token IS NULL OR (isfinite(first_attempted_at) AND isfinite(dispatch_before)
    AND dispatch_before>first_attempted_at AND dispatch_before<=first_attempted_at+interval '250 milliseconds')),
  CHECK (status NOT IN ('queued','cancelled') OR attempt_token IS NULL),
  CHECK (status NOT IN ('submitting','processing','confirmed','submission_unknown') OR attempt_token IS NOT NULL),
  CHECK (status NOT IN ('processing','confirmed') OR feed_id IS NOT NULL),
  CHECK (feed_id IS NULL OR attempt_token IS NOT NULL)
);

-- Enforce at enqueue as well as claim. A second key cannot wait behind an
-- older action and then silently publish later. Scope is across tenants,
-- business clients, connections and operation type, not just a mapping ID.
CREATE UNIQUE INDEX jumia_manual_update_one_remote_mutation
  ON public.jumia_product_update_requests(environment,shop_id,seller_sku)
  WHERE status IN ('queued','submitting','processing','submission_unknown');
CREATE INDEX jumia_manual_update_connection
  ON public.jumia_product_update_requests(integration_id,merchant_id,id);
CREATE INDEX jumia_manual_update_mapping ON public.jumia_product_update_requests(mapping_id);
CREATE INDEX jumia_manual_update_batch_item
  ON public.jumia_product_update_requests(batch_item_id,batch_id,merchant_id,seller_sku);

ALTER TABLE public.jumia_product_update_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.jumia_product_update_requests FROM PUBLIC,anon,authenticated,service_role,authenticator,
  jumia_quota_reserver,jumia_credential_loader,jumia_preflight_worker,jumia_preflight_proof_writer;
GRANT SELECT (id,merchant_id,integration_id,original_mapping_id,operation,status,safe_error,created_at,updated_at)
  ON public.jumia_product_update_requests TO authenticated;
CREATE POLICY jumia_manual_update_read ON public.jumia_product_update_requests FOR SELECT TO authenticated
  USING (EXISTS (SELECT FROM public.merchants m WHERE m.id=merchant_id AND m.user_id=(SELECT auth.uid()))
    OR public.check_staff_permission((SELECT auth.uid()),merchant_id,'integrations','manage'));

-- A mapping can only select a candidate. Only the immutable R4 group,
-- committed one-shot attempt, undisputed receipt and exact creation row can
-- identify the remote listing. An invalidated original epoch is still valid
-- *historical identity*: routine rotation cannot erase creation. Live grant
-- identity/revision is a separate input for fresh manual scope proof.
CREATE FUNCTION jumia_create_private.manual_update_listing(p_merchant uuid,p_integration uuid,p_mapping uuid)
RETURNS TABLE(batch_id uuid,item_id uuid,product_id uuid,variant_id uuid,environment text,shop text,
  seller_sku text,parent_sku text,variation text,business_client text,country text,
  provider_product_id uuid,provider_variation_id uuid,creation_feed_id uuid,creation_attempt_id uuid,
  live_authorization_id uuid,live_grant_revision bigint)
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT b.id,i.id,i.source_product_id,i.source_variant_id,r.environment,r.shop,r.sku,f.parent_sku,f.variation,
    b.business_client_code,b.country_code,(e.row->>'productId')::uuid,(e.row->>'variationId')::uuid,c.feed_id,a.attempt_id,
    g.id,g.rotation_version
  FROM public.jumia_product_mappings m
  JOIN public.marketplace_integrations x ON x.id=p_integration AND x.merchant_id=p_merchant
    AND x.platform='jumia' AND x.is_active AND x.connection_method='self_authorization' AND x.country_code='NG'
    AND x.shop_id COLLATE "C"=m.jumia_shop_id COLLATE "C"
  JOIN public.jumia_product_export_batches b ON b.integration_id=x.id AND b.merchant_id=p_merchant
    AND b.jumia_shop_id COLLATE "C"=x.shop_id COLLATE "C"
    AND b.business_client_code COLLATE "C"=x.marketplace_key COLLATE "C" AND b.country_code=x.country_code
  JOIN jumia_pf.destination d ON d.batch_id=b.id AND d.acquired
  JOIN jumia_pf.reservation r ON r.environment=d.environment AND r.shop=m.jumia_shop_id COLLATE "C"
    AND r.sku=m.jumia_seller_sku COLLATE "C" AND r.batch_id=b.id AND r.merchant_id=p_merchant
  JOIN public.jumia_product_export_batch_items i ON i.id=r.item_id AND i.batch_id=b.id AND i.merchant_id=p_merchant
    AND i.source_product_id=m.product_id AND i.product_id=m.product_id
    AND i.source_variant_id IS NOT DISTINCT FROM m.variant_id AND i.variant_id IS NOT DISTINCT FROM m.variant_id
  JOIN jumia_create_private.feed_member f ON f.item_id=i.id AND f.seller_sku=r.sku
    AND f.feed_group_id=i.batch_feed_id
  JOIN jumia_create_private.attempt a ON a.feed_group_id=f.feed_group_id
    AND a.frame->>'batchId'=b.id::text AND a.frame#>>'{scope,merchantId}'=p_merchant::text
    AND a.frame#>>'{scope,integrationId}'=x.id::text AND a.frame#>>'{scope,environment}'=r.environment
    AND a.frame#>>'{scope,shopId}'=r.shop AND a.frame#>>'{scope,businessClientCode}'=b.business_client_code
    AND a.frame#>>'{scope,countryCode}'=b.country_code AND a.frame#>>'{scope,authorizationId}'=d.authorization_id::text
  JOIN public.jumia_authorizations g ON g.id=x.jumia_authorization_id AND g.merchant_id=p_merchant
    AND g.rotation_version>0 AND isfinite(g.token_expires_at) AND g.token_expires_at>statement_timestamp()
  JOIN jumia_pf.batch_connection_epoch z ON z.batch_id=b.id
  JOIN jumia_pf.connection_epoch k ON k.epoch_id=z.epoch_id
    AND a.frame->>'epochId'=k.epoch_id::text AND k.merchant_id=p_merchant AND k.integration_id=x.id
    AND k.authorization_id=d.authorization_id AND k.environment=r.environment AND k.shop_id=r.shop
    AND k.business_client_code=b.business_client_code AND k.country_code=b.country_code
  JOIN jumia_create_private.create_receipt c ON c.attempt_id=a.attempt_id AND c.environment=r.environment
  JOIN jumia_create_private.create_settlement s ON s.attempt_id=a.attempt_id
  CROSS JOIN LATERAL jsonb_array_elements(coalesce(s.checkpoint->'rows','[]')) e(row)
  WHERE m.id=p_mapping AND m.merchant_id=p_merchant AND m.is_active IS TRUE
    AND m.jumia_product_id COLLATE "C"=e.row->>'productId' AND e.row->>'itemId'=i.id::text
    AND e.row->>'sellerSku'=r.sku AND e.row->>'kind'='created'
    AND jumia_create_private.create_evidence_uuid(e.row->'productId')
    AND jumia_create_private.create_evidence_uuid(e.row->'variationId')
    -- An old accepted-value cursor does not prove application. Only the
    -- exact creation receipt may be present; legacy stock evidence holds.
    AND (m.last_feed_id IS NULL OR m.last_feed_id COLLATE "C"=c.feed_id::text)
    AND NOT EXISTS (SELECT FROM public.jumia_product_mappings alias
      WHERE alias.id<>m.id AND alias.jumia_shop_id COLLATE "C"=r.shop
        AND (alias.jumia_seller_sku COLLATE "C"=r.sku OR alias.jumia_sku COLLATE "C"=r.sku))
    AND NOT EXISTS (SELECT FROM jumia_stock_private.batch_member sm
      JOIN jumia_stock_private.batch sb ON sb.id=sm.batch_id
      WHERE sb.environment=r.environment AND sb.shop_id::text=r.shop AND sm.seller_sku=r.sku
        AND sb.state IN ('unknown','accepted'))
    AND NOT jumia_create_private.create_receipt_is_disputed(a.attempt_id,c.environment,c.feed_id)
$$;

-- Not a configuration switch. New work needs a future reviewed migration
-- with a trusted scope/dispatch adapter; there is no setter or calling role.
CREATE FUNCTION jumia_create_private.manual_price_dispatch_ready()
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT false
$$;

CREATE FUNCTION public.create_jumia_product_update_request(
  p_merchant_id uuid,p_integration_id uuid,p_mapping_id uuid,p_idempotency_key text,p_operation text
) RETURNS TABLE (request_id uuid,status text,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='250ms' AS $$
DECLARE
  v_user uuid:=(SELECT auth.uid());
  v_row public.jumia_product_update_requests;
  v_listing record;
BEGIN
  IF v_user IS NULL OR NOT (
    EXISTS (SELECT FROM public.merchants m WHERE m.id=p_merchant_id AND m.user_id=v_user)
    OR public.check_staff_permission(v_user,p_merchant_id,'integrations','manage') IS TRUE
  ) THEN RAISE insufficient_privilege; END IF;
  IF p_integration_id IS NULL OR p_mapping_id IS NULL OR p_idempotency_key IS NULL
    OR octet_length(p_idempotency_key)>800 OR char_length(p_idempotency_key) NOT BETWEEN 8 AND 200
    OR btrim(p_idempotency_key)<>p_idempotency_key OR (p_operation COLLATE "C" IN ('price','stock')) IS NOT TRUE
  THEN RAISE invalid_parameter_value; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'jumia-manual-update/'||p_merchant_id::text||'/'||p_idempotency_key,0));
  SELECT * INTO v_row FROM public.jumia_product_update_requests q
    WHERE q.merchant_id=p_merchant_id AND q.idempotency_key=p_idempotency_key;
  IF FOUND THEN
    IF ROW(v_row.integration_id,v_row.original_mapping_id,v_row.operation)
      IS DISTINCT FROM ROW(p_integration_id,p_mapping_id,p_operation COLLATE "C")
    THEN RAISE unique_violation; END IF;
    IF v_row.status='queued' AND v_row.queue_expires_at<=clock_timestamp() THEN
      UPDATE public.jumia_product_update_requests q SET status='cancelled',safe_error='expired',updated_at=clock_timestamp()
        WHERE q.id=v_row.id AND q.status='queued' AND q.attempt_token IS NULL AND q.queue_expires_at<=clock_timestamp();
      SELECT * INTO STRICT v_row FROM public.jumia_product_update_requests q WHERE q.id=v_row.id;
    END IF;
    RETURN QUERY SELECT v_row.id,v_row.status,true;
    RETURN;
  END IF;
  -- Stock's API has no client selector. No independent target-only proof
  -- exists for it, so new stock requests are explicitly disabled.
  IF p_operation COLLATE "C" <> 'price' OR jumia_create_private.manual_price_dispatch_ready() IS NOT TRUE THEN
    RAISE object_not_in_prerequisite_state USING MESSAGE='Manual Jumia update is disabled';
  END IF;
  PERFORM 1 FROM public.marketplace_integrations x
    WHERE x.id=p_integration_id AND x.merchant_id=p_merchant_id AND x.platform='jumia' AND x.is_active
    FOR UPDATE;
  IF NOT FOUND THEN RAISE no_data_found; END IF;
  PERFORM 1 FROM public.merchants WHERE id=p_merchant_id FOR SHARE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  IF private.merchant_has_marketplace_sync_v1(p_merchant_id,clock_timestamp()) IS NOT TRUE
  THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO v_listing FROM jumia_create_private.manual_update_listing(p_merchant_id,p_integration_id,p_mapping_id);
  IF NOT FOUND THEN RAISE no_data_found; END IF;
  -- Expire only definitely-unsent work for this exact remote identity. No
  -- timeout, unrelated merchant or listing can release an attempted write.
  UPDATE public.jumia_product_update_requests q SET status='cancelled',safe_error='expired',updated_at=clock_timestamp()
  WHERE q.environment=v_listing.environment AND q.shop_id=v_listing.shop AND q.seller_sku=v_listing.seller_sku
    AND q.status='queued' AND q.attempt_token IS NULL AND q.queue_expires_at<=clock_timestamp();
  INSERT INTO public.jumia_product_update_requests AS q (merchant_id,integration_id,original_mapping_id,mapping_id,
    batch_id,batch_item_id,source_product_id,source_variant_id,idempotency_key,operation,environment,shop_id,
    seller_sku,parent_sku,variation,business_client_code,country_code,provider_product_id,provider_variation_id)
  VALUES (p_merchant_id,p_integration_id,p_mapping_id,p_mapping_id,v_listing.batch_id,v_listing.item_id,
    v_listing.product_id,v_listing.variant_id,p_idempotency_key,p_operation,v_listing.environment,v_listing.shop,
    v_listing.seller_sku,v_listing.parent_sku,v_listing.variation,v_listing.business_client,v_listing.country,
    v_listing.provider_product_id,v_listing.provider_variation_id)
  RETURNING q.* INTO v_row;
  RETURN QUERY SELECT v_row.id,v_row.status,false;
END $$;

-- Mapping removal (including canonical product/variant FK cascade) clears
-- the live link, but only never-attempted work can release the scope.
CREATE FUNCTION jumia_create_private.cancel_unlinked_manual_update()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF NEW.status='queued' AND NEW.attempt_token IS NULL THEN
    NEW.status:='cancelled';
    NEW.safe_error:='source_missing';
    NEW.updated_at:=clock_timestamp();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cancel_unlinked_jumia_manual_update BEFORE UPDATE OF mapping_id
  ON public.jumia_product_update_requests FOR EACH ROW
  WHEN (OLD.mapping_id IS NOT NULL AND NEW.mapping_id IS NULL)
  EXECUTE FUNCTION jumia_create_private.cancel_unlinked_manual_update();

CREATE FUNCTION jumia_create_private.cancel_unsent_manual_updates()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.jumia_product_update_requests q SET status='cancelled',
    safe_error='connection_changed',updated_at=statement_timestamp()
  WHERE q.integration_id=OLD.id AND q.merchant_id=OLD.merchant_id AND q.status='queued' AND q.attempt_token IS NULL;
  RETURN NULL;
END $$;
CREATE TRIGGER cancel_unsent_jumia_manual_updates AFTER UPDATE OF
  is_active,jumia_authorization_id,shop_id,marketplace_key,country_code,connection_method
  ON public.marketplace_integrations FOR EACH ROW
  WHEN (OLD.platform='jumia' AND
    (OLD.is_active,OLD.jumia_authorization_id,OLD.shop_id,OLD.marketplace_key,OLD.country_code,OLD.connection_method)
    IS DISTINCT FROM
    (NEW.is_active,NEW.jumia_authorization_id,NEW.shop_id,NEW.marketplace_key,NEW.country_code,NEW.connection_method))
  EXECUTE FUNCTION jumia_create_private.cancel_unsent_manual_updates();

REVOKE ALL ON FUNCTION jumia_create_private.manual_update_listing(uuid,uuid,uuid),
  jumia_create_private.cancel_unsent_manual_updates(),jumia_create_private.manual_price_dispatch_ready(),
  jumia_create_private.cancel_unlinked_manual_update()
  FROM PUBLIC,anon,authenticated,service_role,authenticator,
    jumia_quota_reserver,jumia_credential_loader,jumia_preflight_worker,jumia_preflight_proof_writer;
REVOKE ALL ON FUNCTION public.create_jumia_product_update_request(uuid,uuid,uuid,text,text)
  FROM PUBLIC,anon,authenticated,service_role,authenticator;
GRANT EXECUTE ON FUNCTION public.create_jumia_product_update_request(uuid,uuid,uuid,text,text) TO authenticated;
COMMIT;
