-- PostgreSQL limits a repetition bound to 255. Four adjacent groups match
-- the 1,000-character staging bound without an invalid regular expression.
CREATE OR REPLACE FUNCTION private.brilstash_sanitize_display(p_text text)
RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = '' AS $$
DECLARE result text := left(p_text, 100000);
DECLARE next_result text;
BEGIN
  FOR pass IN 1..10 LOOP
    EXIT WHEN strpos(result, '<') = 0;
    next_result := regexp_replace(result, '<[^>]{0,250}[^>]{0,250}[^>]{0,250}[^>]{0,250}>', '', 'g');
    EXIT WHEN next_result = result;
    result := next_result;
  END LOOP;
  RETURN left(private.brilstash_trim_display(result), 10000);
END;
$$;

-- Reject renamed sources even when price, slug and variant UUID remain unchanged.
-- The URL, price, selection and available units must still match on every page.
CREATE OR REPLACE FUNCTION private.brilstash_full_inventory_ok(release_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
WITH scope AS MATERIALIZED (
  SELECT r.installation_id, i.merchant_id, r.identities, r.products, g.payload AS pilot
  FROM private.brilstash_full_releases r
  JOIN private.brilstash_installations i ON i.id=r.installation_id
  JOIN private.brilstash_generations g ON g.installation_id=i.id AND g.id=r.pilot_generation_id
  WHERE r.id=release_id AND r.revoked_at IS NULL
), parents AS MATERIALIZED (
  SELECT p.id,p.merchant_id,p.price,p.slug,p.condition,p.manage_stock,p.stock_quantity,p.has_condition_offers,
    p.has_variants OR p.variant_model='sku_matrix' AS matrix,
    coalesce(nullif(a.inventory_tracking_policy,'inherit'),
      nullif(p.inventory_tracking_policy,'inherit'),'off') AS policy
  FROM scope i JOIN public.products p ON p.merchant_id=i.merchant_id AND p.status='active'
  LEFT JOIN public.product_variants a ON a.id=p.inventory_anchor_variant_id
    AND a.merchant_id=p.merchant_id AND a.product_id=p.id AND a.is_inventory_anchor
), variants AS MATERIALIZED (
  SELECT count(*) OVER (PARTITION BY p.id) AS siblings,p.id AS parent,v.id,coalesce(v.price_override,p.price) AS price,p.slug,coalesce(v.condition,p.condition) AS condition,v.attributes,v.stock_quantity,p.manage_stock,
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
  SELECT 'variant' AS kind,id,parent,price,slug,condition,attributes,stock_quantity,manage_stock,policy FROM variants WHERE siblings <= 128
  UNION ALL
  SELECT 'product',id,id,price,slug,condition,'{}'::jsonb,stock_quantity,manage_stock,policy FROM simple
  UNION ALL
  SELECT 'offer',o.id,p.id,o.price,p.slug,o.condition,'{}'::jsonb,o.stock_quantity,true,p.policy FROM simple p
  CROSS JOIN LATERAL (
    SELECT po.id,po.price,po.condition,po.stock_quantity FROM public.product_offers po
    WHERE po.product_id=p.id AND po.merchant_id=p.merchant_id AND po.status='active'
    ORDER BY po.condition,po.id LIMIT 16
  ) o WHERE p.has_condition_offers
    AND private.brilstash_canonical_offer_condition(o.condition) IS NOT NULL
    AND private.brilstash_canonical_offer_condition(o.condition)
      IS DISTINCT FROM private.brilstash_canonical_offer_condition(p.condition)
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
    private.brilstash_sanitize_display(concat_ws(' — ',nullif(parent_product.name,''),
      specs.label,nullif(replace(s.condition,'_',' '),''))) AS expected_title, s.price, 'https://ogabassey.com' || private.brilstash_source_product_url_suffix(
      jsonb_build_object('slug',s.slug,'kind',s.kind,'id',s.id,'condition',s.condition)) AS product_url,
    encode(sha256(convert_to('["' || s.kind || '","' || s.parent::text || '",' ||
      coalesce(to_json(s.condition)::text,'null') || ',[' || coalesce(specs.identity_parts,'') || ']]','UTF8')),'hex') AS identity_hash,
    CASE WHEN s.manage_stock IS FALSE AND s.policy IN ('off','serialized_then_unlimited') THEN 100
         WHEN s.manage_stock AND s.policy='off' THEN s.stock_quantity END AS units, (s.attributes IS NULL OR jsonb_typeof(s.attributes)='object') AS valid_attributes
  FROM sources s JOIN public.products parent_product ON parent_product.id=s.parent
  JOIN scope i ON i.merchant_id=parent_product.merchant_id
  -- Mirror stageFullCatalogue: preserve delimiters inside the source name,
  -- compose the ordered selection label, then sanitize the entire title.
  CROSS JOIN LATERAL (
    SELECT string_agg('[' || to_json(k.key)::text || ',' || to_json(val)::text || ']',',' ORDER BY k.ord) AS identity_parts,
      string_agg(CASE WHEN k.key='warranty' AND val !~* '\mwarranty\M'
        THEN val || ' warranty' ELSE val END,' / ' ORDER BY k.ord)
        FILTER (WHERE k.key IN ('processor','storage','ram','color','size','sim_type','connectivity',
          'edition','series','band','configuration','charging_case','glass','touchbar','keyboard',
          'warranty','form_factor','display_type','chip_configuration','bundle')) AS label
    FROM jsonb_each(CASE WHEN jsonb_typeof(s.attributes)='object' THEN s.attributes ELSE '{}'::jsonb END) attr(key,value)
    JOIN attribute_keys k ON k.key=attr.key
    CROSS JOIN LATERAL (SELECT regexp_replace(CASE WHEN jsonb_typeof(attr.value)='number' THEN trim_scale((attr.value #>> '{}')::numeric)::text ELSE attr.value #>> '{}' END,'^[[:space:]]+|[[:space:]]+$','','g') AS val) trimmed
    WHERE jsonb_typeof(attr.value) IN ('string','number') AND val<>''
  ) specs
)
SELECT EXISTS (SELECT FROM scope) AND NOT EXISTS (
  SELECT FROM scope i CROSS JOIN LATERAL jsonb_array_elements(i.products) AS items(item)
  LEFT JOIN available a ON a.external_id=item->>'external_id'
  WHERE NOT EXISTS (SELECT FROM jsonb_array_elements(i.pilot) AS originals(original) WHERE original=item)
    AND (a.valid_attributes AND a.units >= (item->>'stock_quantity')::numeric
      AND a.price = (item->>'price_naira')::numeric AND a.product_url = (item->>'product_url')
      AND a.expected_title=item->>'title'
      AND a.identity_hash = (i.identities->>a.external_id)) IS NOT TRUE
)
$$;
REVOKE ALL ON FUNCTION private.brilstash_full_inventory_ok(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.brilstash_full_inventory_ok(uuid) TO baci_brilstash_reader;
