-- Dormant one-target source issuance. No worker access, registration or wire
-- call. Only a trusted future adapter may submit fixed-transport evidence and
-- use a provisional result after it sees the durable COMMIT.
BEGIN;

CREATE TABLE jumia_stock_private.target_lookup (
  id uuid PRIMARY KEY,
  merchant_id uuid NOT NULL,
  mapping_id uuid NOT NULL,
  observation_id uuid NOT NULL,
  scope jsonb NOT NULL CHECK(jsonb_typeof(scope)='object' AND octet_length(scope::text)<=2048),
  marketplace jsonb NOT NULL CHECK(jsonb_typeof(marketplace)='object' AND octet_length(marketplace::text)<=512),
  source jsonb NOT NULL CHECK(jsonb_typeof(source)='object' AND octet_length(source::text)<=2048),
  opened_ms bigint NOT NULL CHECK(opened_ms>0),
  expires_ms bigint NOT NULL CHECK(expires_ms>opened_ms AND expires_ms-opened_ms<=10000),
  UNIQUE(observation_id,mapping_id)
);
CREATE TABLE jumia_stock_private.target_issuance (
  lookup_id uuid PRIMARY KEY REFERENCES jumia_stock_private.target_lookup(id),
  batch_id uuid UNIQUE NOT NULL REFERENCES jumia_stock_private.batch(id),
  environment text COLLATE "C" NOT NULL CHECK(environment IN ('staging','production')),
  mapping_id uuid NOT NULL,
  shop_id uuid NOT NULL,
  seller_sku text COLLATE "C" NOT NULL CHECK(octet_length(seller_sku) BETWEEN 1 AND 256),
  product_sid uuid NOT NULL
);
CREATE INDEX target_issuance_mapping_idx ON jumia_stock_private.target_issuance(environment,mapping_id);
CREATE INDEX target_issuance_shop_sku_idx ON jumia_stock_private.target_issuance(environment,shop_id,seller_sku);
CREATE INDEX target_issuance_sid_idx ON jumia_stock_private.target_issuance(environment,product_sid);
ALTER TABLE jumia_stock_private.target_lookup ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_stock_private.target_issuance ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER keep_target_lookup BEFORE UPDATE OR DELETE ON jumia_stock_private.target_lookup
  FOR EACH ROW EXECUTE FUNCTION jumia_stock_private.keep_source_evidence();
CREATE TRIGGER keep_target_issuance BEFORE UPDATE OR DELETE ON jumia_stock_private.target_issuance
  FOR EACH ROW EXECUTE FUNCTION jumia_stock_private.keep_source_evidence();
-- The existing source/handoff readers compare the batch against the original
-- approval and proof deadline. A retired new proof never becomes current again.
CREATE TRIGGER keep_retired_target_proof BEFORE UPDATE ON jumia_stock_private.batch
  FOR EACH ROW WHEN (OLD.proof_until=TIMESTAMPTZ '0001-01-01 00:00:00+00')
  EXECUTE FUNCTION jumia_stock_private.keep_source_evidence();
REVOKE ALL ON jumia_stock_private.target_lookup,jumia_stock_private.target_issuance
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader,
    jumia_order_scheduler,jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;

-- Caller locks the real merchant first (the immediate mapping FK fences new
-- aliases), verifies the sealed observation, then pins the existing mappings
-- in ID order. Stamps deny changes within a short lookup, not durable versions.
CREATE FUNCTION jumia_stock_private.target_lookup_source(p_scope jsonb,p_market jsonb,p_mapping uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  tenant uuid:=(p_scope->>'merchantId')::uuid; integration uuid:=(p_scope->>'integrationId')::uuid;
  shop text:=p_scope->>'shopId'; namespace text; m record; p record;
  variant_stamp text; qty integer; mapping_count integer;
BEGIN
  namespace:=CASE WHEN p_scope->>'connectionType'='oauth' THEN 'oauth' ELSE p_market->>'marketplaceKey' END;
  PERFORM 1 FROM public.marketplace_integrations i WHERE i.id=integration AND i.merchant_id=tenant
    AND i.shop_id COLLATE "C"=shop AND i.platform='jumia' AND i.is_active
    AND i.connection_method COLLATE "C"=p_scope->>'connectionType' AND i.marketplace_key COLLATE "C"=namespace
    AND i.sync_config->'stock'='true'::jsonb FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.jumia_product_mappings WHERE merchant_id=tenant ORDER BY id LIMIT 1001 FOR SHARE NOWAIT;
  GET DIAGNOSTICS mapping_count=ROW_COUNT;
  IF mapping_count>1000 THEN RETURN NULL; END IF;
  SELECT a.product_id,a.variant_id,a.jumia_seller_sku AS sku,a.jumia_product_id AS reference,
    pg_relation_filenode(a.tableoid)::text||':'||a.xmin::text||':'||a.ctid::text||':'||a.cmin::text AS stamp
    INTO m FROM public.jumia_product_mappings a WHERE a.id=p_mapping AND a.merchant_id=tenant
    AND a.jumia_shop_id COLLATE "C"=shop AND a.marketplace_key COLLATE "C"=namespace AND a.sync_status='synced'
    AND a.is_active IS DISTINCT FROM FALSE AND a.sync_inventory IS DISTINCT FROM FALSE;
  IF NOT FOUND OR m.sku IS NULL OR octet_length(m.sku) NOT BETWEEN 1 AND 256
    OR btrim(m.sku,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')=''
    OR m.reference IS NULL OR m.reference COLLATE "C" !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR m.reference IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')
  THEN RETURN NULL; END IF;
  IF EXISTS (SELECT FROM public.jumia_product_mappings a WHERE a.id<>p_mapping AND a.merchant_id=tenant
    AND a.jumia_shop_id COLLATE "C"=shop AND a.jumia_seller_sku COLLATE "C"=m.sku AND a.sync_status='synced'
    AND a.is_active IS DISTINCT FROM FALSE AND a.sync_inventory IS DISTINCT FROM FALSE) THEN RETURN NULL; END IF;
  SELECT q.stock,q.stock_quantity,
    pg_relation_filenode(q.tableoid)::text||':'||q.xmin::text||':'||q.ctid::text||':'||q.cmin::text AS stamp
    INTO p FROM public.products q WHERE q.id=m.product_id AND q.merchant_id=tenant FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF m.variant_id IS NOT NULL THEN
    SELECT greatest(0,v.stock_quantity),
      pg_relation_filenode(v.tableoid)::text||':'||v.xmin::text||':'||v.ctid::text||':'||v.cmin::text
      INTO qty,variant_stamp FROM public.product_variants v WHERE v.id=m.variant_id
      AND v.product_id=m.product_id AND v.merchant_id=tenant FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN NULL; END IF;
  ELSIF p.stock_quantity IS NULL OR (p.stock_quantity<=0 AND p.stock>0) THEN
    qty:=greatest(0,p.stock);
  ELSE qty:=greatest(0,p.stock_quantity);
  END IF;
  RETURN jsonb_build_object('localProductId',m.product_id,'localVariantId',m.variant_id,'sellerSku',m.sku,
    'referenceId',m.reference,'stock',qty,'mappingStamp',m.stamp,'productStamp',p.stamp,'variantStamp',variant_stamp);
END $$;

CREATE FUNCTION jumia_stock_private.open_stock_target_lookup(p_observation uuid,p_scope jsonb,p_mapping uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE tenant uuid; observation jsonb; market jsonb; source jsonb; started bigint; expires bigint; nonce uuid;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
    OR jsonb_typeof(p_scope)<>'object' OR octet_length(p_scope::text)>2048 THEN RETURN NULL; END IF;
  tenant:=(p_scope->>'merchantId')::uuid;
  PERFORM 1 FROM public.merchants WHERE id=tenant FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  observation:=jumia_operational_private.read_observation(p_observation,p_scope);
  market:=observation->'stockMarketplace';
  IF jsonb_typeof(market) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
  source:=jumia_stock_private.target_lookup_source(p_scope,market,p_mapping);
  IF source IS NULL THEN RETURN NULL; END IF;
  started:=jumia_operational_private.now_ms();
  expires:=least(started+10000,(observation->>'expiresAt')::bigint);
  IF started<(observation->>'observedAt')::bigint OR started>=expires THEN RETURN NULL; END IF;
  nonce:=gen_random_uuid();
  INSERT INTO jumia_stock_private.target_lookup(id,merchant_id,mapping_id,observation_id,scope,marketplace,source,opened_ms,expires_ms)
    VALUES(nonce,tenant,p_mapping,p_observation,p_scope,market,source,started,expires);
  IF jumia_operational_private.now_ms() NOT BETWEEN started AND expires-1
    OR private.merchant_has_marketplace_sync_v1(tenant,clock_timestamp()) IS NOT TRUE
  THEN RAISE lock_not_available; END IF;
  RETURN jsonb_build_object('purpose','stock-target-read','lookupId',nonce,'observationId',p_observation,
    'scope',p_scope,'sellerSku',source->'sellerSku','marketplace',market,'expiresAt',expires);
EXCEPTION WHEN lock_not_available OR data_exception OR unique_violation THEN RETURN NULL;
END $$;

-- Call only after the same sorted mapping/SKU/SID advisory locks as claims.
-- Claim locks its batch before advisory keys; NOWAIT makes the reverse order
-- fail closed. Only never-admitted expired batches can be retired here.
CREATE FUNCTION jumia_stock_private.clear_expired_target_reservation(
  p_environment text,p_shop uuid,p_mapping uuid,p_sku text,p_sid uuid
) RETURNS void LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE predecessor jumia_stock_private.batch%ROWTYPE;
  retired constant timestamptz:=TIMESTAMPTZ '0001-01-01 00:00:00+00';
BEGIN
  FOR predecessor IN
    SELECT b.* FROM jumia_stock_private.target_issuance r JOIN jumia_stock_private.batch b ON b.id=r.batch_id
    WHERE r.environment=p_environment COLLATE "C"
      AND (r.mapping_id=p_mapping OR (r.shop_id=p_shop AND r.seller_sku=p_sku COLLATE "C") OR r.product_sid=p_sid)
      AND b.proof_until<>retired
      AND NOT EXISTS (SELECT FROM jumia_stock_private.settlement_receipt s
        WHERE s.batch_id=b.id AND s.attempt_id=b.attempt_id AND s.feed_id=b.feed_id)
    ORDER BY b.id FOR UPDATE OF b NOWAIT
  LOOP
    IF predecessor.state<>'new' OR clock_timestamp()<predecessor.proof_until
      OR predecessor.attempt_id IS NOT NULL OR predecessor.quota_jti IS NOT NULL OR predecessor.attempted_at IS NOT NULL
      OR EXISTS(SELECT FROM jumia_stock_private.batch_member m WHERE m.batch_id=predecessor.id)
      OR EXISTS(SELECT FROM jumia_stock_private.dispatch_receipt d WHERE d.batch_id=predecessor.id)
    THEN RAISE lock_not_available; END IF;
    UPDATE jumia_stock_private.batch SET proof_until=retired WHERE id=predecessor.id;
  END LOOP;
END $$;

CREATE FUNCTION jumia_stock_private.issue_stock_target_batch(p_evidence jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  keys constant text[]:=ARRAY['kind','lookupId','observationId','scope','sellerSku','marketplace',
    'productSetSid','variationSid','observedAt','expiresAt'];
  nonce uuid; tenant uuid; t jumia_stock_private.target_lookup%ROWTYPE; observation jsonb; expires bigint; seen bigint;
  started bigint; finished bigint; parent_sid uuid; variant_sid uuid; b uuid; lease uuid; deadline timestamptz;
  source jsonb; target jsonb; frame jsonb; digest bytea; mode text; grant_id uuid; lock_key bigint;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
    OR current_setting('synchronous_commit')<>'on' OR current_setting('fsync')<>'on'
    OR jsonb_typeof(p_evidence)<>'object' OR octet_length(p_evidence::text)>4096
    OR NOT p_evidence ?& keys OR p_evidence-keys<>'{}'::jsonb
    OR p_evidence->'kind'<>'"stock-target-read-correlation"'::jsonb
    OR jsonb_typeof(p_evidence->'observedAt')<>'number' OR jsonb_typeof(p_evidence->'expiresAt')<>'number'
    OR (p_evidence->>'observedAt') !~ '^[0-9]{1,15}$' OR (p_evidence->>'expiresAt') !~ '^[0-9]{1,15}$'
  THEN RETURN NULL; END IF;
  nonce:=(p_evidence->>'lookupId')::uuid;
  parent_sid:=(p_evidence->>'productSetSid')::uuid; variant_sid:=(p_evidence->>'variationSid')::uuid;
  IF parent_sid IS NULL OR variant_sid IS NULL OR parent_sid=variant_sid
    OR parent_sid IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')
    OR variant_sid IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')
    OR p_evidence->'productSetSid' IS DISTINCT FROM to_jsonb(parent_sid)
    OR p_evidence->'variationSid' IS DISTINCT FROM to_jsonb(variant_sid) THEN RETURN NULL; END IF;
  SELECT merchant_id INTO tenant FROM jumia_stock_private.target_lookup WHERE id=nonce;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.merchants WHERE id=tenant FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO t FROM jumia_stock_private.target_lookup WHERE id=nonce AND merchant_id=tenant FOR UPDATE NOWAIT;
  IF NOT FOUND OR EXISTS(SELECT FROM jumia_stock_private.target_issuance WHERE lookup_id=nonce)
    OR p_evidence->'lookupId' IS DISTINCT FROM to_jsonb(t.id)
    OR p_evidence->'observationId' IS DISTINCT FROM to_jsonb(t.observation_id)
    OR p_evidence->'scope' IS DISTINCT FROM t.scope OR p_evidence->'marketplace' IS DISTINCT FROM t.marketplace
    OR p_evidence->'sellerSku' IS DISTINCT FROM t.source->'sellerSku'
    OR t.source->'referenceId' NOT IN (to_jsonb(parent_sid),to_jsonb(variant_sid)) THEN RETURN NULL; END IF;
  started:=jumia_operational_private.now_ms();
  seen:=(p_evidence->>'observedAt')::bigint; expires:=(p_evidence->>'expiresAt')::bigint;
  IF seen<t.opened_ms OR seen>started OR expires>t.expires_ms OR expires<=started THEN RETURN NULL; END IF;
  observation:=jumia_operational_private.read_observation(t.observation_id,t.scope);
  IF observation IS NULL OR observation->'stockMarketplace' IS DISTINCT FROM t.marketplace THEN RETURN NULL; END IF;
  source:=jumia_stock_private.target_lookup_source(t.scope,t.marketplace,t.mapping_id);
  IF source IS DISTINCT FROM t.source THEN RETURN NULL; END IF;

  -- The same exact lock identities and order as the later generation/claim
  -- primitives. These locks expire with the source write, never admit a POST.
  FOR lock_key IN SELECT DISTINCT hashtextextended(k.identity,0) FROM (VALUES
    ('jumia-stock/'||(t.scope->>'environment')||'/'||t.mapping_id::text),
    ('jumia-stock-sku/'||(t.scope->>'environment')||'/'||(t.scope->>'shopId')||'/'||(source->>'sellerSku')),
    ('jumia-stock-product/'||(t.scope->>'environment')||'/'||variant_sid::text)
  ) k(identity) ORDER BY 1 LOOP
    IF NOT pg_try_advisory_xact_lock(lock_key) THEN RETURN NULL; END IF;
  END LOOP;
  PERFORM jumia_stock_private.clear_expired_target_reservation(t.scope->>'environment',
    (t.scope->>'shopId')::uuid,t.mapping_id,source->>'sellerSku',variant_sid);
  b:=gen_random_uuid(); lease:=gen_random_uuid(); deadline:=to_timestamp(expires/1000.0);
  target:=jsonb_build_array(jsonb_build_object('mappingId',t.mapping_id,'localProductId',source->'localProductId',
    'localVariantId',source->'localVariantId','sellerSku',source->'sellerSku','referenceId',source->'referenceId','outboundSid',variant_sid));
  frame:=jsonb_build_array(jsonb_build_object('mappingId',t.mapping_id,'sellerSku',source->'sellerSku',
    'id',variant_sid,'stock',source->'stock'));
  digest:=sha256(convert_to(frame::text,'UTF8'));
  mode:=t.scope->>'connectionType';
  grant_id:=(CASE WHEN mode='oauth' THEN t.scope->>'familyId' ELSE t.scope->>'authorizationId' END)::uuid;
  INSERT INTO jumia_stock_private.batch(id,lease_id,proof_id,lease_until,proof_until,environment,merchant_id,integration_id,
    shop_id,marketplace_key,connection_type,credential_revision,payload_sha256)
    VALUES(b,lease,nonce,deadline+interval '30 seconds',deadline,t.scope->>'environment',tenant,
      (t.scope->>'integrationId')::uuid,(t.scope->>'shopId')::uuid,t.marketplace->>'marketplaceKey',mode,
      (t.scope->>'grantRevision')::bigint,digest);
  INSERT INTO jumia_stock_private.source_approval(batch_id,lease_id,proof_id,environment,merchant_id,integration_id,shop_id,
    marketplace_key,connection_type,credential_revision,authorization_id,oauth_family_id,country_code,observed_at,expires_at,receipt_sha256,targets)
    VALUES(b,lease,nonce,t.scope->>'environment',tenant,(t.scope->>'integrationId')::uuid,(t.scope->>'shopId')::uuid,
      t.marketplace->>'marketplaceKey',mode,(t.scope->>'grantRevision')::bigint,CASE WHEN mode='self_authorization' THEN grant_id END,
      CASE WHEN mode='oauth' THEN grant_id END,t.marketplace->>'countryCode',to_timestamp(seen/1000.0),deadline,
      sha256(convert_to(p_evidence::text,'UTF8')),target);
  IF jumia_stock_private.prepare_source_frame(b) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  INSERT INTO jumia_stock_private.target_issuance(lookup_id,batch_id,environment,mapping_id,shop_id,seller_sku,product_sid)
    VALUES(nonce,b,t.scope->>'environment',t.mapping_id,(t.scope->>'shopId')::uuid,source->>'sellerSku',variant_sid);
  finished:=jumia_operational_private.now_ms();
  IF finished<started OR finished>=expires OR private.merchant_has_marketplace_sync_v1(tenant,clock_timestamp()) IS NOT TRUE
  THEN RAISE lock_not_available; END IF;
  RETURN jsonb_build_object('status','provisional','batchId',b,'leaseId',lease,'proofId',nonce,'scope',t.scope,
    'authorityId',grant_id,'proofExpiresAt',expires,'expiresAt',expires+30000,'frameSha256',encode(digest,'hex'));
EXCEPTION WHEN lock_not_available OR data_exception OR integrity_constraint_violation THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION jumia_stock_private.target_lookup_source(jsonb,jsonb,uuid),
  jumia_stock_private.clear_expired_target_reservation(text,uuid,uuid,text,uuid),
  jumia_stock_private.open_stock_target_lookup(uuid,jsonb,uuid),jumia_stock_private.issue_stock_target_batch(jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader,
    jumia_order_scheduler,jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMIT;
