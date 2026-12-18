-- The immutable external_id already commits to installation, source kind and
-- UUID. Reconstruct those references from live rows without exposing raw IDs.
CREATE FUNCTION private.brilstash_full_inventory_ok(release_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
WITH scope AS MATERIALIZED (
  SELECT r.installation_id, i.merchant_id, r.products, g.payload AS pilot
  FROM private.brilstash_full_releases r
  JOIN private.brilstash_installations i ON i.id=r.installation_id
  JOIN private.brilstash_generations g ON g.installation_id=i.id AND g.id=r.pilot_generation_id
  WHERE r.id=release_id AND r.revoked_at IS NULL
), parents AS MATERIALIZED (
  SELECT p.id,p.merchant_id,p.manage_stock,p.stock_quantity,p.has_condition_offers,
    p.has_variants OR p.variant_model='sku_matrix' AS matrix,
    coalesce(nullif(a.inventory_tracking_policy,'inherit'),
      nullif(p.inventory_tracking_policy,'inherit'),'off') AS policy
  FROM scope i JOIN public.products p ON p.merchant_id=i.merchant_id AND p.status='active'
  LEFT JOIN public.product_variants a ON a.id=p.inventory_anchor_variant_id
    AND a.merchant_id=p.merchant_id AND a.product_id=p.id AND a.is_inventory_anchor
), variants AS MATERIALIZED (
  SELECT p.id AS parent,v.id,v.stock_quantity,p.manage_stock,
    coalesce(nullif(v.inventory_tracking_policy,'inherit'),p.policy) AS policy
  FROM parents p JOIN public.product_variants v ON v.product_id=p.id
    AND v.merchant_id=p.merchant_id AND v.is_inventory_anchor IS NOT TRUE
    AND (to_jsonb(v)->>'is_active') IS DISTINCT FROM 'false'
    AND to_jsonb(v)->>'archived_at' IS NULL AND to_jsonb(v)->>'deleted_at' IS NULL
    AND coalesce(to_jsonb(v)->>'status','active')='active'
), simple AS MATERIALIZED (
  SELECT p.* FROM parents p WHERE p.matrix IS NOT TRUE
    AND NOT EXISTS (SELECT FROM variants v WHERE v.parent=p.id)
), sources AS (
  SELECT 'variant' AS kind,id,stock_quantity,manage_stock,policy FROM variants
  UNION ALL
  SELECT 'product',id,stock_quantity,manage_stock,policy FROM simple
  UNION ALL
  SELECT 'offer',o.id,o.stock_quantity,true,p.policy FROM simple p
  JOIN public.product_offers o ON o.product_id=p.id AND o.merchant_id=p.merchant_id
    AND o.status='active' WHERE p.has_condition_offers
), available AS MATERIALIZED (
  SELECT 'baci-' || encode(sha256(convert_to('["' || i.installation_id::text || '","' ||
    s.kind || ':' || s.id::text || '"]','UTF8')),'hex') AS external_id,
    CASE WHEN s.manage_stock IS FALSE AND s.policy IN ('off','serialized_then_unlimited') THEN 100
         WHEN s.manage_stock AND s.policy='off' THEN s.stock_quantity END AS units
  FROM sources s CROSS JOIN scope i
)
SELECT EXISTS (SELECT FROM scope) AND NOT EXISTS (
  SELECT FROM scope i CROSS JOIN LATERAL jsonb_array_elements(i.products) AS items(item)
  LEFT JOIN available a ON a.external_id=item->>'external_id'
  WHERE NOT EXISTS (SELECT FROM jsonb_array_elements(i.pilot) AS originals(original) WHERE original=item)
    AND (a.units >= (item->>'stock_quantity')::numeric) IS NOT TRUE
)
$$;
REVOKE ALL ON FUNCTION private.brilstash_full_inventory_ok(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.brilstash_full_inventory_ok(uuid) TO baci_brilstash_reader;

CREATE OR REPLACE FUNCTION public.read_brilstash_full_page(p_bearer text,p_page integer,p_limit integer,p_min_price numeric,p_digest text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE pilot jsonb := public.read_brilstash_page(p_bearer,1,100,250000);
DECLARE snapshot private.brilstash_full_releases%ROWTYPE;
DECLARE total integer;
DECLARE start_at bigint;
BEGIN
  IF pilot->>'status' IS DISTINCT FROM 'ok' THEN RETURN pilot; END IF;
  -- Internal verification grants also return a credentialId. Only a registered
  -- partner credential for this bearer can authorize expanded reads.
  IF NOT EXISTS (
    SELECT FROM private.brilstash_credentials c
    WHERE c.id = (pilot->>'credentialId')::uuid
      AND c.bearer_digest = sha256(convert_to(p_bearer,'UTF8'))
      AND c.revoked_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > statement_timestamp())
  ) THEN RETURN '{"status":"unauthorized"}'::jsonb; END IF;
  IF p_page IS NULL OR p_page < 1 OR p_limit IS DISTINCT FROM 100 OR p_min_price IS DISTINCT FROM 250000
  THEN RETURN '{"status":"invalid_query"}'::jsonb; END IF;
  SELECT r.* INTO snapshot FROM private.brilstash_full_releases r
  JOIN private.brilstash_installations i ON i.id=r.installation_id
    AND i.active_generation_id=r.pilot_generation_id AND i.intended_credential_id=r.credential_id
    AND i.serving_revision=r.serving_revision AND i.credential_revision=r.credential_revision
    AND i.catalogue_revision=r.catalogue_revision AND i.admission='open' AND i.retired_at IS NULL
  WHERE r.digest=p_digest AND r.revoked_at IS NULL AND r.pilot_digest=pilot->>'payloadDigest'
    AND r.pilot_generation_id=(pilot->>'generationId')::uuid AND r.credential_id=(pilot->>'credentialId')::uuid
    AND r.source_time <= statement_timestamp() AND r.source_time > statement_timestamp() - interval '26 hours';
  IF NOT FOUND OR private.brilstash_full_inventory_ok(snapshot.id) IS NOT TRUE THEN RETURN '{"status":"unavailable"}'::jsonb; END IF;
  total := jsonb_array_length(snapshot.products);
  start_at := (p_page::bigint - 1)*100;
  IF start_at >= total THEN RETURN '{"status":"invalid_query"}'::jsonb; END IF;
  RETURN jsonb_build_object('status','ok','generationId',snapshot.id,'credentialId',snapshot.credential_id,
    'payloadDigest',snapshot.digest,'totalCount',total,'totalPages',(total+99)/100,
    'products',(SELECT jsonb_agg(item ORDER BY ord) FROM jsonb_array_elements(snapshot.products)
      WITH ORDINALITY AS rows(item,ord) WHERE ord > start_at AND ord <= start_at+100));
END $$;
