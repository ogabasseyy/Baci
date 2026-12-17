-- Old releases lack reviewed identities and therefore cannot serve.
ALTER TABLE private.brilstash_full_releases ADD COLUMN IF NOT EXISTS identities jsonb;
CREATE OR REPLACE FUNCTION private.release_brilstash_full(raw_stage text, reviewed_digest text, reviewed_hash text, readiness text)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE stage jsonb := raw_stage::jsonb;
DECLARE items jsonb := stage->'products';
DECLARE source_time timestamptz := (stage->>'sourceTime')::timestamptz;
DECLARE release_id uuid;
BEGIN
  IF jsonb_typeof(stage->'identities') IS DISTINCT FROM 'object' OR raw_stage IS NULL OR reviewed_digest IS NULL OR stage->>'digest' IS DISTINCT FROM reviewed_digest
    OR encode(sha256(convert_to(raw_stage,'UTF8')),'hex') IS DISTINCT FROM reviewed_hash
    OR stage->'rejected' IS DISTINCT FROM '[]'::jsonb OR jsonb_typeof(items) IS DISTINCT FROM 'array'
    OR source_time IS NULL OR source_time > statement_timestamp() OR source_time <= statement_timestamp() - interval '26 hours'
    OR (SELECT count(DISTINCT item->>'external_id') FROM jsonb_array_elements(items) item) <> jsonb_array_length(items)
    OR EXISTS (SELECT FROM jsonb_array_elements(items) item WHERE
      jsonb_typeof(item->'price_naira') IS DISTINCT FROM 'number' OR (item->>'price_naira')::numeric < 250000
      OR jsonb_typeof(item->'stock_quantity') IS DISTINCT FROM 'number' OR (item->>'stock_quantity')::integer < 1
      OR length(btrim(coalesce(item->>'external_id',''))) = 0)
  THEN RAISE invalid_parameter_value USING MESSAGE = 'invalid BrilStash release'; END IF;

  INSERT INTO private.brilstash_full_releases(installation_id,pilot_generation_id,credential_id,
    serving_revision,credential_revision,catalogue_revision,pilot_digest,digest,file_hash,readiness_ref,source_time,products,identities)
  SELECT i.id,g.id,i.intended_credential_id,i.serving_revision,i.credential_revision,i.catalogue_revision,
    g.payload_digest,reviewed_digest,reviewed_hash,readiness,source_time,items,stage->'identities'
  FROM private.brilstash_installations i JOIN private.brilstash_generations g
    ON g.installation_id=i.id AND g.id=i.active_generation_id
  WHERE i.id=(stage->>'installationId')::uuid AND i.merchant_id=(stage->>'merchantId')::uuid
    AND i.admission='open' AND i.retired_at IS NULL AND i.source_on_demand AND i.single_page_only
    AND g.payload_digest=stage->>'pilotDigest' AND jsonb_array_length(g.payload)=7
    AND NOT EXISTS (SELECT FROM jsonb_array_elements(g.payload) pilot
      WHERE NOT EXISTS (SELECT FROM jsonb_array_elements(items) item WHERE item=pilot))
    AND private.brilstash_live_refresh(i.id,g.id) IS TRUE
  FOR UPDATE OF i RETURNING id INTO release_id;
  IF release_id IS NULL THEN RAISE EXCEPTION 'BrilStash pilot mismatch'; END IF;
  RETURN release_id;
END $$;
REVOKE ALL ON FUNCTION private.release_brilstash_full(text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- The immutable external_id already commits to installation, source kind and
-- UUID. Reconstruct those references from live rows without exposing raw IDs.
CREATE OR REPLACE FUNCTION private.brilstash_full_inventory_ok(release_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
WITH scope AS MATERIALIZED (
  SELECT r.installation_id, i.merchant_id, r.identities, r.products, g.payload AS pilot
  FROM private.brilstash_full_releases r
  JOIN private.brilstash_installations i ON i.id=r.installation_id
  JOIN private.brilstash_generations g ON g.installation_id=i.id AND g.id=r.pilot_generation_id
  WHERE r.id=release_id AND r.revoked_at IS NULL
), parents AS MATERIALIZED (
  SELECT p.id,p.merchant_id,p.condition,p.manage_stock,p.stock_quantity,p.has_condition_offers,
    p.has_variants OR p.variant_model='sku_matrix' AS matrix,
    coalesce(nullif(a.inventory_tracking_policy,'inherit'),
      nullif(p.inventory_tracking_policy,'inherit'),'off') AS policy
  FROM scope i JOIN public.products p ON p.merchant_id=i.merchant_id AND p.status='active'
  LEFT JOIN public.product_variants a ON a.id=p.inventory_anchor_variant_id
    AND a.merchant_id=p.merchant_id AND a.product_id=p.id AND a.is_inventory_anchor
), variants AS MATERIALIZED (
  SELECT p.id AS parent,v.id,coalesce(v.condition,p.condition) AS condition,v.attributes,v.stock_quantity,p.manage_stock,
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
  SELECT 'variant' AS kind,id,parent,condition,attributes,stock_quantity,manage_stock,policy FROM variants
  UNION ALL
  SELECT 'product',id,id,condition,'{}'::jsonb,stock_quantity,manage_stock,policy FROM simple
  UNION ALL
  SELECT 'offer',o.id,p.id,o.condition,'{}'::jsonb,o.stock_quantity,true,p.policy FROM simple p
  JOIN public.product_offers o ON o.product_id=p.id AND o.merchant_id=p.merchant_id
    AND o.status='active' WHERE p.has_condition_offers
), attribute_keys AS (
  -- Order mirrors fullAttributes. Hash compact JSON tuples just as stage.ts does.
  SELECT key,ord FROM unnest(ARRAY[
  'ram',
  'storage',
  'processor',
  'color',
  'model',
  'display',
  'screen_size',
  'sim_type',
  'platform',
  'case_size',
  'connectivity',
  'graphics',
  'size',
  'capacity',
  'resolution',
  'year',
  'edition',
  'region',
  'band_size',
  'gpu',
  'os',
  'series',
  'band',
  'configuration',
  'charging_case',
  'glass',
  'touchbar',
  'keyboard',
  'warranty',
  'form_factor',
  'display_type',
  'chip_configuration',
  'bundle']) WITH ORDINALITY AS keys(key,ord)
), available AS MATERIALIZED (
  SELECT 'baci-' || encode(sha256(convert_to('["' || i.installation_id::text || '","' ||
    s.kind || ':' || s.id::text || '"]','UTF8')),'hex') AS external_id,
    encode(sha256(convert_to('["' || s.kind || '","' || s.parent::text || '",' ||
      coalesce(to_json(s.condition)::text,'null') || ',[' || coalesce((
        SELECT string_agg('[' || to_json(k.key)::text || ',' || to_json(val)::text || ']',',' ORDER BY k.ord)
        FROM jsonb_each(CASE WHEN jsonb_typeof(s.attributes)='object' THEN s.attributes ELSE '{}'::jsonb END) attr(key,value)
        JOIN attribute_keys k ON k.key=attr.key
        CROSS JOIN LATERAL (SELECT regexp_replace(CASE WHEN jsonb_typeof(attr.value)='number' THEN trim_scale((attr.value #>> '{}')::numeric)::text ELSE attr.value #>> '{}' END,'^[[:space:]]+|[[:space:]]+$','','g') AS val) trimmed
        WHERE jsonb_typeof(attr.value) IN ('string','number') AND val<>''
      ),'') || ']]','UTF8')),'hex') AS identity_hash,
    CASE WHEN s.manage_stock IS FALSE AND s.policy IN ('off','serialized_then_unlimited') THEN 100
         WHEN s.manage_stock AND s.policy='off' THEN s.stock_quantity END AS units, (s.attributes IS NULL OR jsonb_typeof(s.attributes)='object') AS valid_attributes
  FROM sources s CROSS JOIN scope i
)
SELECT EXISTS (SELECT FROM scope) AND NOT EXISTS (
  SELECT FROM scope i CROSS JOIN LATERAL jsonb_array_elements(i.products) AS items(item)
  LEFT JOIN available a ON a.external_id=item->>'external_id'
  WHERE NOT EXISTS (SELECT FROM jsonb_array_elements(i.pilot) AS originals(original) WHERE original=item)
    AND (a.valid_attributes AND a.units >= (item->>'stock_quantity')::numeric
      AND a.identity_hash = (i.identities->>a.external_id)) IS NOT TRUE
)
$$;
REVOKE ALL ON FUNCTION private.brilstash_full_inventory_ok(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.brilstash_full_inventory_ok(uuid) TO baci_brilstash_reader;
