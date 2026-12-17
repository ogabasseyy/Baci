-- A complete in-shop catalog page can contradict an earlier identity even
-- when the currently queried SKU cannot qualify. Held evidence has no
-- candidate, match row or cursor; it can add facts only and must hold that SKU.
BEGIN;

CREATE FUNCTION jumia_create_private.derive_create_catalog_census_hold(p_work jsonb,p_evidence jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
DECLARE
  c jsonb:=p_work->'checkpoint'; products jsonb:=p_evidence->'productIds'; page jsonb:=p_evidence->'witnesses';
  reason text:=p_evidence->>'reason'; pending jsonb; idx integer; ids jsonb; merged jsonb;
BEGIN
  IF c->>'stage' IS DISTINCT FROM 'catalog' OR jsonb_typeof(p_evidence) IS DISTINCT FROM 'object'
    OR p_evidence-ARRAY['kind','reason','shopId','productIds','witnesses']<>'{}'::jsonb
    OR p_evidence->>'kind' IS DISTINCT FROM 'catalog-hold'
    OR (reason IN ('catalog-conflict','catalog-incomplete')) IS NOT TRUE
    OR jsonb_typeof(p_evidence->'shopId') IS DISTINCT FROM 'string'
    OR p_evidence->'shopId' IS DISTINCT FROM p_work#>'{scope,shopId}'
    OR jsonb_typeof(products) IS DISTINCT FROM 'array' OR jsonb_typeof(page) IS DISTINCT FROM 'array'
  THEN RETURN NULL; END IF;
  IF jsonb_array_length(products) NOT BETWEEN 1 AND 256 OR jsonb_array_length(page) NOT BETWEEN 1 AND 512 THEN RETURN NULL; END IF;
  IF EXISTS (
    SELECT FROM jsonb_array_elements(products) x(id)
    WHERE jumia_create_private.create_evidence_uuid(x.id) IS NOT TRUE OR NOT EXISTS (
      SELECT FROM jsonb_array_elements(page) v(w) WHERE v.w->'productId'=x.id)
  ) OR EXISTS (
    SELECT FROM jsonb_array_elements(page) v(w)
    WHERE jumia_create_private.create_evidence_uuid(v.w->'variationId') IS NOT TRUE
  ) THEN RETURN NULL; END IF;
  SELECT jsonb_agg(x.w->'variationId' ORDER BY x.n) INTO ids
    FROM jsonb_array_elements(page) WITH ORDINALITY x(w,n);
  -- Do not apply positive-coverage uniqueness checks here. Repeated IDs
  -- (including outright contradictions) are exactly why some pages are held.
  merged:=jumia_create_private.merge_create_catalog_witnesses(c->'witnesses',
    p_evidence||jsonb_build_object('variationIds',ids));
  IF merged IS NULL THEN RETURN NULL; END IF;
  SELECT r.value,(r.n-1)::int INTO pending,idx FROM jsonb_array_elements(c->'rows') WITH ORDINALITY r(value,n)
    WHERE r.value->>'kind'='pending' ORDER BY r.n LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  p_work:=jsonb_set(p_work,'{checkpoint,witnesses}',merged);
  IF merged='null'::jsonb THEN RETURN jumia_create_private.advance_create_settlement(p_work,c->'rows'); END IF;
  RETURN jumia_create_private.advance_create_settlement(p_work,jsonb_set(c->'rows',ARRAY[idx::text],
    pending||jsonb_build_object('kind','unresolved','reason',reason)));
END $$;

CREATE OR REPLACE FUNCTION jumia_create_private.derive_create_catalog_checkpoint(p_work jsonb,p_evidence jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
DECLARE
  c jsonb:=p_work->'checkpoint'; s jsonb:=p_work->'scope'; pending jsonb; i jsonb; r jsonb;
  proposed jsonb; idx integer; path text[]; token text; rev integer; spent integer; products jsonb; variations jsonb; witnesses jsonb;
BEGIN
  IF p_evidence->>'kind'='catalog-hold' THEN
    RETURN jumia_create_private.derive_create_catalog_census_hold(p_work,p_evidence);
  END IF;
  IF jsonb_typeof(p_evidence) IS DISTINCT FROM 'object' OR p_evidence-ARRAY['kind','nextToken','rows','productIds','variationIds','witnesses']<>'{}'::jsonb
    OR p_evidence->>'kind' IS DISTINCT FROM 'catalog' OR jsonb_typeof(p_evidence->'rows') IS DISTINCT FROM 'array'
    OR (jsonb_typeof(p_evidence->'nextToken') IN ('null','string')) IS NOT TRUE THEN RETURN NULL; END IF;
  IF jsonb_array_length(p_evidence->'rows')>1 THEN RETURN NULL; END IF;
  products:=jumia_create_private.merge_create_catalog_ids(c->'seenProductIds',p_evidence->'productIds',256);
  variations:=jumia_create_private.merge_create_catalog_ids(c->'seenVariationIds',p_evidence->'variationIds',512);
  IF products IS NULL OR variations IS NULL THEN RETURN NULL; END IF;
  witnesses:=jumia_create_private.merge_create_catalog_witnesses(c->'witnesses',p_evidence);
  IF witnesses IS NULL THEN RETURN NULL; END IF;
  token:=p_evidence->>'nextToken';
  IF token IS NOT NULL AND (octet_length(token) NOT BETWEEN 1 AND 2048 OR btrim(token,
    U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')=''
    OR (c->'tokens') ? token) THEN RETURN NULL; END IF;
  SELECT q.value,(q.n-1)::int INTO pending,idx FROM jsonb_array_elements(c->'rows') WITH ORDINALITY q(value,n)
    WHERE q.value->>'kind'='pending' ORDER BY q.n LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  i:=p_work->'items'->idx; path:=ARRAY[idx::text];
  r:=p_evidence#>'{rows,0}'; proposed:=c->'candidate';
  rev:=(c->>'revision')::int+1; spent:=(c->>'spent')::int;
  IF r IS NOT NULL THEN
    IF proposed IS DISTINCT FROM 'null'::jsonb OR jsonb_typeof(r) IS DISTINCT FROM 'object'
      OR r-ARRAY['shopId','sellerSku','parentSku','variation','productId','variationId','businessClientCode','countryCode']<>'{}'::jsonb
      OR r->'shopId' IS DISTINCT FROM s->'shopId' OR r->'sellerSku' IS DISTINCT FROM i->'sellerSku'
      OR r->'parentSku' IS DISTINCT FROM i->'parentSku' OR r->'variation' IS DISTINCT FROM i->'variation'
      OR r->'businessClientCode' IS DISTINCT FROM s->'businessClientCode' OR r->>'countryCode' IS DISTINCT FROM 'NG'
      OR jumia_create_private.create_evidence_uuid(r->'productId') IS NOT TRUE
      OR jumia_create_private.create_evidence_uuid(r->'variationId') IS NOT TRUE
      OR NOT ((p_evidence->'productIds') ? (r->>'productId')) OR NOT ((p_evidence->'variationIds') ? (r->>'variationId'))
      OR NOT ((p_evidence->'witnesses') @> jsonb_build_array(jsonb_build_object(
        'productId',r->'productId','variationId',r->'variationId',
        'sellerSkuSha256',encode(sha256(convert_to(r->>'sellerSku','UTF8')),'hex'))))
      OR (pending->>'feedProductId' IS NOT NULL AND r->'productId' IS DISTINCT FROM pending->'feedProductId')
    THEN RETURN NULL; END IF;
    proposed:=jsonb_build_object('productId',r->'productId','variationId',r->'variationId');
  END IF;
  c:=c||jsonb_build_object('witnesses',witnesses);
  p_work:=jsonb_set(p_work,'{checkpoint}',c);
  IF witnesses='null'::jsonb THEN RETURN jumia_create_private.advance_create_settlement(p_work,c->'rows'); END IF;
  IF token IS NOT NULL THEN
    IF spent<8 THEN RETURN c||jsonb_build_object('revision',rev,'candidate',proposed,
      'tokens',(c->'tokens')||jsonb_build_array(token),'seenProductIds',products,'seenVariationIds',variations); END IF;
    proposed:=pending||'{"kind":"unresolved","reason":"catalog-incomplete"}'::jsonb;
  ELSIF proposed='null'::jsonb THEN
    IF spent<8 THEN RETURN c||jsonb_build_object('revision',rev,'candidate',NULL,'tokens','[]'::jsonb,
      'seenProductIds','[]'::jsonb,'seenVariationIds','[]'::jsonb); END IF;
    proposed:=pending||'{"kind":"unresolved","reason":"not-found"}'::jsonb;
  ELSE
    proposed:=pending||proposed||'{"kind":"matched"}'::jsonb;
  END IF;
  RETURN jumia_create_private.advance_create_settlement(p_work,jsonb_set(c->'rows',path,proposed));
END $$;

REVOKE ALL ON FUNCTION jumia_create_private.derive_create_catalog_census_hold(jsonb,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_preflight_worker,jumia_preflight_proof_writer,
    jumia_quota_reserver,jumia_credential_loader;
COMMIT;
