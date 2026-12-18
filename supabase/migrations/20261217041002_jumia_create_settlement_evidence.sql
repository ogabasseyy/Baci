-- These transitions operate only on the locked, attempt-bound checkpoint.
-- The future trusted read adapter alone must attest exact GET/EOF/schema
-- facts; no display object, raw caller proof, or replayed history is authority.
BEGIN;

CREATE FUNCTION jumia_create_private.create_evidence_uuid(p_id jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT jsonb_typeof(p_id)='string' AND (p_id#>>'{}') COLLATE "C"
    ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
$$;

CREATE FUNCTION jumia_create_private.advance_create_settlement(p_work jsonb,p_rows jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
DECLARE rev integer; final_rows jsonb;
BEGIN
  rev:=(p_work#>>'{checkpoint,revision}')::int+1;
  IF EXISTS(SELECT FROM jsonb_array_elements(p_rows) r WHERE r->>'kind'='pending') THEN
    RETURN jsonb_build_object('stage','catalog','revision',rev,'spent',0,'tokens','[]'::jsonb,'candidate',NULL,
      'seenProductIds','[]'::jsonb,'seenVariationIds','[]'::jsonb,'rows',p_rows);
  END IF;
  -- Cross-check all siblings, including successful feed product hints for
  -- withheld rows. A variation cannot identify two local SKUs; a product
  -- cannot span multiple families (nor can a family span multiple products).
  WITH members AS MATERIALIZED (
    SELECT r.value AS row,r.n,i.value->>'parentSku' AS family,
      coalesce(r.value->>'productId',r.value->>'feedProductId') AS product,
      r.value->>'variationId' AS variation
    FROM jsonb_array_elements(p_rows) WITH ORDINALITY r(value,n)
    JOIN jsonb_array_elements(p_work->'items') WITH ORDINALITY i(value,n) USING(n)
  ), product_conflict AS (
    SELECT product FROM members WHERE product IS NOT NULL GROUP BY product HAVING count(DISTINCT family COLLATE "C")>1
  ), family_conflict AS (
    SELECT family FROM members WHERE product IS NOT NULL GROUP BY family HAVING count(DISTINCT product COLLATE "C")>1
  ), variation_conflict AS (
    SELECT variation FROM members WHERE variation IS NOT NULL GROUP BY variation HAVING count(*)>1
  ) SELECT jsonb_agg(CASE WHEN m.row->>'kind'<>'matched' THEN m.row
    WHEN pc.product IS NOT NULL OR fc.family IS NOT NULL OR vc.variation IS NOT NULL THEN
      (m.row-ARRAY['productId','variationId'])||'{"kind":"unresolved","reason":"catalog-conflict"}'::jsonb
    ELSE (m.row-'feedProductId')||'{"kind":"created"}'::jsonb END ORDER BY m.n) INTO final_rows
  FROM members m LEFT JOIN product_conflict pc ON pc.product COLLATE "C"=m.product COLLATE "C"
    LEFT JOIN family_conflict fc ON fc.family COLLATE "C"=m.family COLLATE "C"
    LEFT JOIN variation_conflict vc ON vc.variation COLLATE "C"=m.variation COLLATE "C";
  RETURN jsonb_build_object('stage','finished','revision',rev,'rows',final_rows);
END $$;

CREATE FUNCTION jumia_create_private.derive_create_feed_checkpoint(p_work jsonb,p_evidence jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
DECLARE expected integer; completed integer; failed integer; verdicts jsonb;
BEGIN
  expected:=jsonb_array_length(p_work->'items');
  IF jsonb_typeof(p_evidence) IS DISTINCT FROM 'object' OR p_evidence-ARRAY['kind','feedId','feedType','feedSource',
      'status','total','completed','failed','rows']<>'{}'::jsonb OR p_evidence->>'kind' IS DISTINCT FROM 'feed'
    OR p_evidence->'feedId' IS DISTINCT FROM p_work->'feedId' OR p_evidence->>'feedType' IS DISTINCT FROM 'ProductCreate'
    OR p_evidence->>'feedSource' IS DISTINCT FROM 'API' OR (p_evidence->>'status' IN ('COMPLETED','FAILED')) IS NOT TRUE
    OR p_evidence->'total' IS DISTINCT FROM to_jsonb(expected) OR jsonb_typeof(p_evidence->'rows') IS DISTINCT FROM 'array'
  THEN RETURN NULL; END IF;
  IF jsonb_array_length(p_evidence->'rows')<>expected OR EXISTS (
    SELECT FROM jsonb_array_elements(p_evidence->'rows') WITH ORDINALITY e(value,n)
    JOIN jsonb_array_elements(p_work->'items') WITH ORDINALITY i(value,n) USING(n)
    WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'object' OR e.value-ARRAY['sellerSku','status','productId']<>'{}'::jsonb
      OR e.value->'sellerSku' IS DISTINCT FROM i.value->'sellerSku'
      OR (e.value->>'status' IN ('COMPLETED','FAILED')) IS NOT TRUE
      OR NOT (e.value->'productId' IS NOT DISTINCT FROM 'null'::jsonb
        OR jumia_create_private.create_evidence_uuid(e.value->'productId') IS TRUE)
  ) THEN RETURN NULL; END IF;
  SELECT count(*) FILTER(WHERE e.value->>'status'='COMPLETED'),count(*) FILTER(WHERE e.value->>'status'='FAILED'),
    jsonb_agg(jsonb_build_object('itemId',i.value->'itemId','sellerSku',i.value->'sellerSku')||
      CASE WHEN e.value->>'status'='FAILED' THEN '{"kind":"rejected"}'::jsonb
      ELSE jsonb_build_object('kind','pending','feedProductId',e.value->'productId') END ORDER BY i.n)
  INTO completed,failed,verdicts
  FROM jsonb_array_elements(p_evidence->'rows') WITH ORDINALITY e(value,n)
  JOIN jsonb_array_elements(p_work->'items') WITH ORDINALITY i(value,n) USING(n);
  IF p_evidence->'completed' IS DISTINCT FROM to_jsonb(completed) OR p_evidence->'failed' IS DISTINCT FROM to_jsonb(failed)
    OR (p_evidence->>'status'='FAILED' AND failed=0) THEN RETURN NULL; END IF;
  RETURN jumia_create_private.advance_create_settlement(p_work,verdicts);
END $$;

CREATE FUNCTION jumia_create_private.merge_create_catalog_ids(p_seen jsonb,p_page jsonb,p_max integer)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF jsonb_typeof(p_page)<>'array' THEN RETURN NULL; END IF;
  IF jsonb_array_length(p_seen)+jsonb_array_length(p_page)>p_max OR EXISTS (
    SELECT FROM jsonb_array_elements(p_page) x(value)
    WHERE jumia_create_private.create_evidence_uuid(x.value) IS NOT TRUE OR p_seen ? (x.value#>>'{}')
  ) OR (SELECT count(DISTINCT value) FROM jsonb_array_elements(p_page))<>jsonb_array_length(p_page) THEN RETURN NULL; END IF;
  RETURN p_seen||p_page;
END $$;

CREATE FUNCTION jumia_create_private.derive_create_catalog_checkpoint(p_work jsonb,p_evidence jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
DECLARE
  c jsonb:=p_work->'checkpoint'; s jsonb:=p_work->'scope'; pending jsonb; i jsonb; r jsonb;
  proposed jsonb; idx integer; path text[]; token text; rev integer; spent integer; products jsonb; variations jsonb;
BEGIN
  IF jsonb_typeof(p_evidence) IS DISTINCT FROM 'object' OR p_evidence-ARRAY['kind','nextToken','rows','productIds','variationIds']<>'{}'::jsonb
    OR p_evidence->>'kind' IS DISTINCT FROM 'catalog' OR jsonb_typeof(p_evidence->'rows') IS DISTINCT FROM 'array'
    OR (jsonb_typeof(p_evidence->'nextToken') IN ('null','string')) IS NOT TRUE THEN RETURN NULL; END IF;
  IF jsonb_array_length(p_evidence->'rows')>1 THEN RETURN NULL; END IF;
  products:=jumia_create_private.merge_create_catalog_ids(c->'seenProductIds',p_evidence->'productIds',256);
  variations:=jumia_create_private.merge_create_catalog_ids(c->'seenVariationIds',p_evidence->'variationIds',512);
  IF products IS NULL OR variations IS NULL THEN RETURN NULL; END IF;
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
      OR (pending->>'feedProductId' IS NOT NULL AND r->'productId' IS DISTINCT FROM pending->'feedProductId')
    THEN RETURN NULL; END IF;
    proposed:=jsonb_build_object('productId',r->'productId','variationId',r->'variationId');
  END IF;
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

REVOKE ALL ON FUNCTION jumia_create_private.create_evidence_uuid(jsonb),jumia_create_private.advance_create_settlement(jsonb,jsonb),
  jumia_create_private.derive_create_feed_checkpoint(jsonb,jsonb),jumia_create_private.merge_create_catalog_ids(jsonb,jsonb,integer),
  jumia_create_private.derive_create_catalog_checkpoint(jsonb,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_preflight_worker,jumia_preflight_proof_writer,
    jumia_quota_reserver,jumia_credential_loader;
COMMIT;
