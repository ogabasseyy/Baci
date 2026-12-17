-- Preserve a bounded catalog identity census across sibling scans. The
-- per-scan duplicate rules are unchanged; identical cross-scan facts collapse
-- but contradictory facts are kept until the final projection decision.
BEGIN;

CREATE FUNCTION jumia_create_private.merge_create_catalog_witnesses(p_prior jsonb,p_evidence jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
DECLARE page jsonb:=p_evidence->'witnesses'; combined jsonb;
BEGIN
  IF jsonb_typeof(p_prior) IS DISTINCT FROM 'array' OR jsonb_array_length(p_prior)>1024
    OR jsonb_typeof(page) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
  IF jsonb_array_length(page)<>jsonb_array_length(p_evidence->'variationIds') OR EXISTS (
    SELECT FROM jsonb_array_elements(page) WITH ORDINALITY x(value,n)
    WHERE jsonb_typeof(x.value) IS DISTINCT FROM 'object'
      OR x.value-ARRAY['productId','variationId','sellerSkuSha256']<>'{}'::jsonb
      OR jumia_create_private.create_evidence_uuid(x.value->'productId') IS NOT TRUE
      OR x.value->'variationId' IS DISTINCT FROM p_evidence->'variationIds'->(x.n-1)::int
      OR NOT ((p_evidence->'productIds') ? (x.value->>'productId'))
      OR jsonb_typeof(x.value->'sellerSkuSha256') IS DISTINCT FROM 'string'
      OR length(x.value->>'sellerSkuSha256')<>64
      OR ((x.value->>'sellerSkuSha256') COLLATE "C" ~ '^[0-9a-f]{64}$') IS NOT TRUE
  ) THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(value ORDER BY first_seen),'[]'::jsonb) INTO combined
  FROM (SELECT value,min(n) AS first_seen FROM jsonb_array_elements(p_prior||page) WITH ORDINALITY x(value,n)
    GROUP BY value) d;
  RETURN CASE WHEN jsonb_array_length(combined)>1024 THEN 'null'::jsonb ELSE combined END;
END $$;

CREATE OR REPLACE FUNCTION jumia_create_private.advance_create_settlement(p_work jsonb,p_rows jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
DECLARE rev integer; final_rows jsonb; witnesses jsonb:=coalesce(p_work#>'{checkpoint,witnesses}','[]'::jsonb);
BEGIN
  rev:=(p_work#>>'{checkpoint,revision}')::int+1;
  IF witnesses='null'::jsonb THEN
    -- Never forget earlier contradictory evidence to fit a later page.
    SELECT jsonb_agg(CASE WHEN r.value->>'kind' IN ('pending','matched')
      THEN (r.value-ARRAY['productId','variationId'])||'{"kind":"unresolved","reason":"catalog-incomplete"}'::jsonb
      ELSE r.value END ORDER BY r.n) INTO final_rows FROM jsonb_array_elements(p_rows) WITH ORDINALITY r(value,n);
    RETURN jsonb_build_object('stage','finished','revision',rev,'rows',final_rows);
  END IF;
  IF EXISTS(SELECT FROM jsonb_array_elements(p_rows) r WHERE r->>'kind'='pending') THEN
    RETURN jsonb_build_object('stage','catalog','revision',rev,'spent',0,'tokens','[]'::jsonb,'candidate',NULL,
      'seenProductIds','[]'::jsonb,'seenVariationIds','[]'::jsonb,'witnesses',witnesses,'rows',p_rows);
  END IF;
  -- Cross-check all siblings, including successful feed product hints for
  -- withheld rows. A variation cannot identify two local SKUs; a product
  -- cannot span multiple families (nor can a family span multiple products).
  WITH members AS MATERIALIZED (
    SELECT r.value AS row,r.n,i.value->>'parentSku' AS family,
      coalesce(r.value->>'productId',r.value->>'feedProductId') AS product,
      r.value->>'variationId' AS variation,
      encode(sha256(convert_to(i.value->>'sellerSku','UTF8')),'hex') AS sku_hash
    FROM jsonb_array_elements(p_rows) WITH ORDINALITY r(value,n)
    JOIN jsonb_array_elements(p_work->'items') WITH ORDINALITY i(value,n) USING(n)
  ), product_conflict AS (
    SELECT product FROM members WHERE product IS NOT NULL GROUP BY product HAVING count(DISTINCT family COLLATE "C")>1
  ), family_conflict AS (
    SELECT family FROM members WHERE product IS NOT NULL GROUP BY family HAVING count(DISTINCT product COLLATE "C")>1
  ), variation_conflict AS (
    SELECT variation FROM members WHERE variation IS NOT NULL GROUP BY variation HAVING count(*)>1
  ), scan_witnesses AS MATERIALIZED (
    SELECT x.value->>'productId' AS product,x.value->>'variationId' AS variation,x.value->>'sellerSkuSha256' AS sku_hash
    FROM jsonb_array_elements(witnesses) x(value)
  ) SELECT jsonb_agg(CASE WHEN m.row->>'kind'<>'matched' THEN m.row
    WHEN pc.product IS NOT NULL OR fc.family IS NOT NULL OR vc.variation IS NOT NULL OR NOT EXISTS (
      SELECT FROM scan_witnesses x WHERE x.variation=m.variation AND x.sku_hash=m.sku_hash AND x.product=m.product
    ) OR EXISTS (
      SELECT FROM scan_witnesses x
      WHERE (x.variation=m.variation AND (x.sku_hash<>m.sku_hash OR x.product<>m.product))
         OR (x.sku_hash=m.sku_hash AND (x.variation<>m.variation OR x.product<>m.product))
    ) THEN
      (m.row-ARRAY['productId','variationId'])||'{"kind":"unresolved","reason":"catalog-conflict"}'::jsonb
    ELSE (m.row-'feedProductId')||'{"kind":"created"}'::jsonb END ORDER BY m.n) INTO final_rows
  FROM members m LEFT JOIN product_conflict pc ON pc.product COLLATE "C"=m.product COLLATE "C"
    LEFT JOIN family_conflict fc ON fc.family COLLATE "C"=m.family COLLATE "C"
    LEFT JOIN variation_conflict vc ON vc.variation COLLATE "C"=m.variation COLLATE "C";
  RETURN jsonb_build_object('stage','finished','revision',rev,'rows',final_rows);
END $$;

CREATE OR REPLACE FUNCTION jumia_create_private.derive_create_catalog_checkpoint(p_work jsonb,p_evidence jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
DECLARE
  c jsonb:=p_work->'checkpoint'; s jsonb:=p_work->'scope'; pending jsonb; i jsonb; r jsonb;
  proposed jsonb; idx integer; path text[]; token text; rev integer; spent integer; products jsonb; variations jsonb; witnesses jsonb;
BEGIN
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

REVOKE ALL ON FUNCTION jumia_create_private.merge_create_catalog_witnesses(jsonb,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_preflight_worker,jumia_preflight_proof_writer,
    jumia_quota_reserver,jumia_credential_loader;
COMMIT;
