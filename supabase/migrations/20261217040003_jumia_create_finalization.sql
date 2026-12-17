BEGIN;
-- Each pack is supplied by the trusted canonical R1 producer, which proves
-- provider category/attribute metadata and constructs the exact flat records.
-- R2 did not store attribute-set metadata. SQL binds it once while enforcing
-- accepted variant/SKU coverage, category, client, currency and the wire hash.
CREATE FUNCTION jumia_create_private.stage_create_group(p_authority jsonb,p_pack jsonb,p_chunk integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' AS $$
DECLARE
  b uuid:=(p_authority->>'batchId')::uuid;
  m uuid:=(p_authority#>>'{scope,merchantId}')::uuid;
  client_code text COLLATE "C":=p_authority#>>'{scope,businessClientCode}';
  shop text COLLATE "C":=p_authority#>>'{scope,shopId}';
  group_id uuid:=gen_random_uuid(); wire text; body jsonb; products jsonb;
  attribute_set uuid; category_code bigint; sku_list jsonb; output jsonb; total integer; affected integer;
BEGIN
  IF jsonb_typeof(p_pack) IS DISTINCT FROM 'object' OR jsonb_typeof(p_pack->'categoryCode') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_pack->'wireBody') IS DISTINCT FROM 'string' THEN RAISE data_exception; END IF;
  wire:=p_pack->>'wireBody';
  IF octet_length(wire) NOT BETWEEN 1 AND 524288
    OR p_pack->>'attributeSetId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    OR p_pack->>'categoryCode' !~ '^[1-9][0-9]{0,15}$' THEN RAISE data_exception; END IF;
  attribute_set:=(p_pack->>'attributeSetId')::uuid;
  category_code:=(p_pack->>'categoryCode')::bigint;
  IF attribute_set IS NULL OR category_code>9007199254740991 OR p_pack IS DISTINCT FROM jsonb_build_object(
    'businessClientCode',client_code,'categoryCode',category_code,'attributeSetId',attribute_set,'wireBody',wire)
  THEN RAISE data_exception; END IF;
  body:=wire::jsonb;
  products:=body->'products';
  IF jsonb_typeof(products) IS DISTINCT FROM 'array'
    OR body IS DISTINCT FROM jsonb_build_object('shopId',shop,'products',products) THEN RAISE data_exception; END IF;
  total:=jsonb_array_length(products);
  IF total NOT BETWEEN 1 AND 1000 OR EXISTS (
    SELECT FROM jsonb_array_elements(products) w(product) WHERE
      jsonb_typeof(product->'sellerSku') IS DISTINCT FROM 'string'
      OR octet_length(product->>'sellerSku') NOT BETWEEN 1 AND 512
      OR jsonb_typeof(product->'parentSku') IS DISTINCT FROM 'string'
      OR octet_length(product->>'parentSku') NOT BETWEEN 1 AND 512
      OR jsonb_typeof(product->'variation') IS DISTINCT FROM 'string'
      OR nullif(btrim(product->>'variation'),'') IS NULL OR octet_length(product->>'variation') NOT BETWEEN 1 AND 2048
      OR product#>'{category,code}' IS DISTINCT FROM to_jsonb(category_code)
      OR CASE WHEN jsonb_typeof(product->'businessClients')='array'
        THEN jsonb_array_length(product->'businessClients')<>1 ELSE true END
      OR product#>'{businessClients,0,businessClientCode}' IS DISTINCT FROM to_jsonb(client_code)
      OR product#>'{businessClients,0,price,currency}' IS DISTINCT FROM to_jsonb('NGN'::text)
  ) THEN RAISE data_exception; END IF;
  SELECT jsonb_agg(product->'sellerSku' ORDER BY pos) INTO sku_list
    FROM jsonb_array_elements(products) WITH ORDINALITY AS w(product,pos);
  output:=p_authority||jsonb_build_object('feedGroupId',group_id,'attributeSetId',attribute_set,
    'categoryCode',category_code,'sellerSkus',sku_list,'wireSha256',encode(sha256(convert_to(wire,'UTF8')),'hex'));
  INSERT INTO public.jumia_product_export_batch_feeds(id,batch_id,merchant_id,business_client_code,jumia_category_code,chunk_index)
    VALUES(group_id,b,m,client_code,category_code::text,p_chunk);
  INSERT INTO jumia_create_private.feed_group(id,batch_id,proof_id,frame)
    VALUES(group_id,b,(p_authority->>'proofId')::uuid,output);
  UPDATE public.jumia_product_export_batch_items i SET batch_feed_id=group_id,updated_at=clock_timestamp()
    FROM jsonb_array_elements(products) w(product)
    WHERE i.batch_id=b AND i.merchant_id=m AND i.batch_feed_id IS NULL AND i.submission_status='queued'
      AND i.seller_sku COLLATE "C"=product->>'sellerSku' COLLATE "C" AND i.parent_sku COLLATE "C"=product->>'parentSku' COLLATE "C"
      AND i.jumia_category_code COLLATE "C"=category_code::text COLLATE "C";
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>total THEN RAISE check_violation; END IF;
  INSERT INTO jumia_create_private.feed_member(feed_group_id,item_id,ordinal,seller_sku,parent_sku,variation)
    SELECT group_id,i.id,pos::integer,i.seller_sku,i.parent_sku,product->>'variation'
    FROM jsonb_array_elements(products) WITH ORDINALITY AS w(product,pos)
    JOIN public.jumia_product_export_batch_items i ON i.batch_feed_id=group_id
      AND i.seller_sku COLLATE "C"=product->>'sellerSku' COLLATE "C" ORDER BY pos;
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>total THEN RAISE check_violation; END IF;
  RETURN output;
END $$;

-- Packs are an ordered array of {attributeSetId, categoryCode,
-- businessClientCode, wireBody}. Return committed group work only through a
-- future trusted adapter; this statement result alone is no dispatch authority.
CREATE FUNCTION jumia_create_private.finalize_create_groups(p_batch uuid,p_proof uuid,p_packs jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  authority jsonb; queued jsonb; pack jsonb; output jsonb:='[]'::jsonb;
  chunk integer:=0; started timestamptz:=clock_timestamp(); checked timestamptz;
BEGIN
  IF jsonb_typeof(p_packs) IS DISTINCT FROM 'array' OR octet_length(p_packs::text)>16777216 THEN RETURN NULL; END IF;
  -- R2 accepts at most 500 product families; every nonempty pack must include
  -- a complete family, so there can never be more than 500 valid packs.
  IF jsonb_array_length(p_packs) NOT BETWEEN 1 AND 500 THEN RETURN NULL; END IF;
  authority:=jumia_create_private.lock_create_authority(p_batch,p_proof,true);
  IF authority IS NULL THEN RETURN NULL; END IF;
  FOR pack IN SELECT value FROM jsonb_array_elements(p_packs) LOOP
    queued:=jumia_create_private.stage_create_group(authority,pack,chunk);
    IF queued IS NULL THEN RAISE check_violation; END IF;
    output:=output||jsonb_build_array(queued);
    chunk:=chunk+1;
  END LOOP;

  -- The membership is an exact cover; a family is the R2 accepted source
  -- product (all its sellable variants), never a caller-provided family key.
  IF EXISTS (SELECT FROM public.jumia_product_export_batch_items WHERE batch_id=p_batch AND batch_feed_id IS NULL)
    OR EXISTS (SELECT FROM public.jumia_product_export_batch_items WHERE batch_id=p_batch GROUP BY source_product_id
      HAVING count(DISTINCT batch_feed_id)<>1)
    OR EXISTS (SELECT FROM jumia_create_private.feed_group WHERE batch_id=p_batch GROUP BY frame->>'categoryCode'
      HAVING count(DISTINCT frame->>'attributeSetId')<>1) THEN RAISE check_violation; END IF;
  UPDATE public.jumia_product_export_batches SET status='queued',updated_at=clock_timestamp()
    WHERE id=p_batch AND status='preflight';
  IF NOT FOUND THEN RAISE lock_not_available; END IF;
  checked:=clock_timestamp();
  IF checked<started OR extract(epoch FROM checked)*1000>=(authority->>'expiresAt')::bigint
    OR private.merchant_has_marketplace_sync_v1((authority#>>'{scope,merchantId}')::uuid,checked) IS NOT TRUE
  THEN RAISE lock_not_available; END IF;
  RETURN output;
EXCEPTION WHEN lock_not_available OR data_exception OR integrity_constraint_violation THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION jumia_create_private.stage_create_group(jsonb,jsonb,integer),
  jumia_create_private.finalize_create_groups(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader,
    jumia_preflight_worker,jumia_preflight_proof_writer;
COMMIT;
