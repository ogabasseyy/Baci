-- Dormant source preview only. There is no issuer, no public RPC, and no
-- path from a preview to stock admission. Future composition must add durable
-- mapping/source generations and a dirty-target settlement CAS first.
BEGIN;

CREATE TABLE jumia_stock_private.source_approval (
  batch_id uuid PRIMARY KEY REFERENCES jumia_stock_private.batch(id),
  lease_id uuid NOT NULL,
  proof_id uuid NOT NULL,
  environment text COLLATE "C" NOT NULL CHECK (environment IN ('staging','production')),
  merchant_id uuid NOT NULL,
  integration_id uuid NOT NULL,
  shop_id uuid NOT NULL,
  marketplace_key text COLLATE "C" NOT NULL,
  connection_type text COLLATE "C" NOT NULL,
  credential_revision bigint NOT NULL CHECK (credential_revision>0),
  authorization_id uuid,
  country_code text COLLATE "C" NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  observed_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  receipt_sha256 bytea NOT NULL CHECK (octet_length(receipt_sha256)=32),
  targets jsonb NOT NULL CHECK (CASE WHEN jsonb_typeof(targets)='array'
    THEN jsonb_array_length(targets) BETWEEN 1 AND 100 AND pg_column_size(targets)<=131072 ELSE false END),
  CHECK ((connection_type='oauth' AND authorization_id IS NULL)
    OR (connection_type='self_authorization' AND authorization_id IS NOT NULL)),
  CHECK (isfinite(observed_at) AND isfinite(expires_at) AND observed_at<expires_at
    AND expires_at-observed_at<=interval '30 seconds')
);

CREATE TABLE jumia_stock_private.source_frame (
  batch_id uuid PRIMARY KEY REFERENCES jumia_stock_private.source_approval(batch_id),
  prepared_at timestamptz NOT NULL CHECK (isfinite(prepared_at)),
  -- Internal member frame only; mappingId must never go onto the wire.
  wire_products jsonb NOT NULL,
  read_set jsonb NOT NULL
);

ALTER TABLE jumia_stock_private.source_approval ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_stock_private.source_frame ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON jumia_stock_private.source_approval,jumia_stock_private.source_frame
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader;

CREATE FUNCTION jumia_stock_private.keep_source_evidence()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  RAISE check_violation USING MESSAGE='Stock source evidence is immutable; prepare a new batch';
END $$;
CREATE TRIGGER keep_source_approval BEFORE UPDATE OR DELETE ON jumia_stock_private.source_approval
  FOR EACH ROW EXECUTE FUNCTION jumia_stock_private.keep_source_evidence();
CREATE TRIGGER keep_source_frame BEFORE UPDATE OR DELETE ON jumia_stock_private.source_frame
  FOR EACH ROW EXECUTE FUNCTION jumia_stock_private.keep_source_evidence();

-- The trusted future issuer has to authenticate the complete provider witness
-- before populating source_approval; this reader never derives that authority
-- from an old mapping, the presence of an integration, or a caller's UUIDs.
CREATE FUNCTION jumia_stock_private.read_source_frame(p_batch uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  b jumia_stock_private.batch%ROWTYPE; a jumia_stock_private.source_approval%ROWTYPE;
  m record; p record; i_stamp text; grant_stamp text; v_qty integer; v_stamp text;
  target jsonb; wire jsonb:='[]'; stamps jsonb:='[]'; qty integer;
  total integer; mappings integer; skus integer; sids integer; ambiguous boolean;
  namespace text; begun timestamptz; finished timestamptz;
  uuid_pattern constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
BEGIN
  IF p_batch IS NULL OR current_setting('transaction_isolation')<>'read committed' THEN RETURN NULL; END IF;
  SELECT * INTO b FROM jumia_stock_private.batch WHERE id=p_batch AND state='new' FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO a FROM jumia_stock_private.source_approval WHERE batch_id=p_batch;
  begun:=clock_timestamp();
  IF NOT FOUND OR begun<a.observed_at OR begun>=a.expires_at OR a.expires_at>b.proof_until
    OR ROW(a.lease_id,a.proof_id,a.environment,a.merchant_id,a.integration_id,a.shop_id,a.marketplace_key,
      a.connection_type,a.credential_revision) IS DISTINCT FROM
      ROW(b.lease_id,b.proof_id,b.environment,b.merchant_id,b.integration_id,b.shop_id,b.marketplace_key,
      b.connection_type,b.credential_revision)
  THEN RETURN NULL; END IF;

  namespace:=CASE WHEN a.connection_type='oauth' THEN 'oauth' ELSE a.marketplace_key END;
  SELECT i.xmin::text||':'||i.ctid::text INTO i_stamp FROM public.marketplace_integrations i
    WHERE i.id=a.integration_id AND i.merchant_id=a.merchant_id AND i.platform='jumia' AND i.is_active
      AND i.shop_id COLLATE "C"=a.shop_id::text AND i.connection_method COLLATE "C"=a.connection_type
      AND i.marketplace_key COLLATE "C"=namespace AND i.jumia_authorization_id IS NOT DISTINCT FROM a.authorization_id
      AND (a.connection_type='oauth' OR i.country_code COLLATE "C"=a.country_code)
      AND i.sync_config->'stock'='true'::jsonb FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF a.connection_type='self_authorization' THEN
    -- No cipher/key/hash projection. Recheck only the linked grant's current
    -- revision and expiry; this does not implement a credential loader.
    SELECT g.xmin::text||':'||g.ctid::text INTO grant_stamp FROM public.jumia_authorizations g
      WHERE g.id=a.authorization_id AND g.merchant_id=a.merchant_id AND g.rotation_version=a.credential_revision
        AND isfinite(g.token_expires_at) AND g.token_expires_at>=a.expires_at FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;

  SELECT count(*),count(DISTINCT (item->>'mappingId') COLLATE "C"),
    count(DISTINCT (item->>'sellerSku') COLLATE "C"),count(DISTINCT (item->>'outboundSid') COLLATE "C")
  INTO total,mappings,skus,sids FROM jsonb_array_elements(a.targets) AS t(item);
  IF total NOT BETWEEN 1 AND 100 OR mappings<>total OR skus<>total OR sids<>total THEN RETURN NULL; END IF;
  -- The wire request has no marketplace selector: eligible aliases in any
  -- namespace of this merchant and shop can target the same listing. Only
  -- this conflict probe spans namespaces; selected members still have to
  -- match the exact one. Future composition must also fence new conflicts.
  WITH scoped AS MATERIALIZED (
    SELECT m2.id,m2.jumia_seller_sku,m2.jumia_product_id
    FROM public.jumia_product_mappings m2
    WHERE m2.merchant_id=a.merchant_id AND m2.jumia_shop_id COLLATE "C"=a.shop_id::text
      AND m2.sync_status='synced'
      AND m2.is_active IS DISTINCT FROM FALSE AND m2.sync_inventory IS DISTINCT FROM FALSE
    LIMIT 1001
  )
  SELECT EXISTS (SELECT FROM scoped OFFSET 1000) OR EXISTS (
    SELECT FROM scoped m2 JOIN jsonb_array_elements(a.targets) AS t(item)
      ON (m2.jumia_seller_sku COLLATE "C"=item->>'sellerSku' OR m2.jumia_product_id COLLATE "C"=item->>'outboundSid')
    WHERE m2.id::text COLLATE "C"<>item->>'mappingId'
  ) INTO ambiguous;
  IF ambiguous THEN RETURN NULL; END IF;
  FOR target IN SELECT item FROM jsonb_array_elements(a.targets) AS t(item) ORDER BY (item->>'mappingId') COLLATE "C" LOOP
    IF jsonb_typeof(target)<>'object' THEN RETURN NULL; END IF;
    IF target-ARRAY['mappingId','localProductId','localVariantId','sellerSku','referenceId','outboundSid']<>'{}'::jsonb
      OR jsonb_typeof(target->'mappingId') IS DISTINCT FROM 'string'
      OR jsonb_typeof(target->'localProductId') IS DISTINCT FROM 'string'
      OR NOT target ? 'localVariantId'
      OR (jsonb_typeof(target->'localVariantId') NOT IN ('null','string'))
      OR jsonb_typeof(target->'sellerSku') IS DISTINCT FROM 'string'
      OR jsonb_typeof(target->'referenceId') IS DISTINCT FROM 'string'
      OR jsonb_typeof(target->'outboundSid') IS DISTINCT FROM 'string'
      OR (target->>'mappingId') COLLATE "C" !~ uuid_pattern
      OR (target->>'localProductId') COLLATE "C" !~ uuid_pattern
      OR (target->>'localVariantId') COLLATE "C" !~ uuid_pattern
      OR (target->>'outboundSid') COLLATE "C" !~ uuid_pattern
      OR target->>'outboundSid' IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')
      OR octet_length(target->>'sellerSku') NOT BETWEEN 1 AND 256 OR btrim(target->>'sellerSku')=''
      OR octet_length(target->>'referenceId') NOT BETWEEN 1 AND 256 OR btrim(target->>'referenceId')=''
    THEN RETURN NULL; END IF;

    SELECT row.product_id,row.variant_id,row.xmin::text||':'||row.ctid::text AS stamp INTO m
      FROM public.jumia_product_mappings row
      WHERE row.id=(target->>'mappingId')::uuid AND row.merchant_id=a.merchant_id
        AND row.product_id=(target->>'localProductId')::uuid
        AND row.variant_id IS NOT DISTINCT FROM (target->>'localVariantId')::uuid
        AND row.jumia_shop_id COLLATE "C"=a.shop_id::text AND row.marketplace_key COLLATE "C"=namespace
        AND row.sync_status='synced' AND row.is_active IS DISTINCT FROM FALSE AND row.sync_inventory IS DISTINCT FROM FALSE
        AND row.jumia_seller_sku COLLATE "C"=target->>'sellerSku' AND row.jumia_product_id COLLATE "C"=target->>'referenceId'
      FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT row.stock,row.stock_quantity,row.xmin::text||':'||row.ctid::text AS stamp INTO p FROM public.products row
      WHERE row.id=m.product_id AND row.merchant_id=a.merchant_id FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN NULL; END IF;
    v_stamp:=NULL;
    IF m.variant_id IS NOT NULL THEN
      SELECT row.stock_quantity,row.xmin::text||':'||row.ctid::text INTO v_qty,v_stamp FROM public.product_variants row
        WHERE row.id=m.variant_id AND row.merchant_id=a.merchant_id AND row.product_id=m.product_id FOR SHARE NOWAIT;
      IF NOT FOUND THEN RETURN NULL; END IF;
      qty:=greatest(0,v_qty);
    ELSIF p.stock_quantity IS NULL OR (p.stock_quantity<=0 AND p.stock>0) THEN
      qty:=greatest(0,p.stock);
    ELSE
      qty:=greatest(0,p.stock_quantity);
    END IF;
    wire:=wire||jsonb_build_array(jsonb_build_object('mappingId',target->>'mappingId','sellerSku',target->>'sellerSku',
      'id',target->>'outboundSid','stock',qty));
    stamps:=stamps||jsonb_build_array(jsonb_build_object('target',target,'mapping',m.stamp,'product',p.stamp,'variant',v_stamp));
  END LOOP;
  IF sha256(convert_to(wire::text,'UTF8')) IS DISTINCT FROM b.payload_sha256 THEN RETURN NULL; END IF;
  finished:=clock_timestamp();
  IF finished<begun OR finished>=a.expires_at THEN RETURN NULL; END IF;

  -- xid/TID are deny-only, short-lived read-set hints, never durable versions.
  RETURN jsonb_build_object('checkedAt',finished,'expiresAt',a.expires_at,'wire',wire,'readSet',jsonb_build_object('batch',to_jsonb(b),
    'receipt',encode(a.receipt_sha256,'hex'),'integration',i_stamp,'grant',grant_stamp,'members',stamps));
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;

CREATE FUNCTION jumia_stock_private.prepare_source_frame(p_batch uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE preview jsonb; checked timestamptz; finished timestamptz;
BEGIN
  preview:=jumia_stock_private.read_source_frame(p_batch);
  IF preview IS NULL THEN RETURN false; END IF;
  checked:=(preview->>'checkedAt')::timestamptz;
  INSERT INTO jumia_stock_private.source_frame(batch_id,prepared_at,wire_products,read_set)
    VALUES(p_batch,checked,preview->'wire',preview->'readSet')
    ON CONFLICT (batch_id) DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  -- A lock wait or work incurred by the INSERT can spend the rest of the
  -- approval. Raising out of this block rolls back a provisional frame.
  finished:=clock_timestamp();
  IF finished<checked OR finished>=(preview->>'expiresAt')::timestamptz THEN RAISE lock_not_available; END IF;
  RETURN true;
EXCEPTION WHEN lock_not_available THEN RETURN false;
END $$;

-- Same-transaction preflight for a future adapter. A true result is not a
-- capability and cannot provision members, consume quota, or claim stock.
CREATE FUNCTION jumia_stock_private.recheck_source_frame(p_batch uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE preview jsonb;
BEGIN
  preview:=jumia_stock_private.read_source_frame(p_batch);
  RETURN preview IS NOT NULL AND EXISTS (SELECT FROM jumia_stock_private.source_frame s
    WHERE s.batch_id=p_batch AND s.prepared_at<=(preview->>'checkedAt')::timestamptz
      AND s.wire_products=preview->'wire' AND s.read_set=preview->'readSet');
END $$;

REVOKE ALL ON FUNCTION jumia_stock_private.keep_source_evidence(),jumia_stock_private.read_source_frame(uuid),
  jumia_stock_private.prepare_source_frame(uuid),jumia_stock_private.recheck_source_frame(uuid)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader;
COMMIT;
