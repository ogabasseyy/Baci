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
    parent_product.name AS product_name, s.price, 'https://ogabassey.com' || private.brilstash_source_product_url_suffix(
      jsonb_build_object('slug',s.slug,'kind',s.kind,'id',s.id,'condition',s.condition)) AS product_url,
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
  FROM sources s JOIN public.products parent_product ON parent_product.id=s.parent
  JOIN scope i ON i.merchant_id=parent_product.merchant_id
)
SELECT EXISTS (SELECT FROM scope) AND NOT EXISTS (
  SELECT FROM scope i CROSS JOIN LATERAL jsonb_array_elements(i.products) AS items(item)
  LEFT JOIN available a ON a.external_id=item->>'external_id'
  WHERE NOT EXISTS (SELECT FROM jsonb_array_elements(i.pilot) AS originals(original) WHERE original=item)
    AND (a.valid_attributes AND a.units >= (item->>'stock_quantity')::numeric
      AND a.price = (item->>'price_naira')::numeric AND a.product_url = (item->>'product_url')
      AND a.product_name=split_part(item->>'title',' — ',1)
      AND a.identity_hash = (i.identities->>a.external_id)) IS NOT TRUE
)
$$;
REVOKE ALL ON FUNCTION private.brilstash_full_inventory_ok(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.brilstash_full_inventory_ok(uuid) TO baci_brilstash_reader;

-- A successful live source check can keep the SAME reviewed bytes available.
-- Never advance source_time, rotate credentials or replace a release mid-pull.
CREATE TABLE private.brilstash_full_refreshes (
  release_id uuid PRIMARY KEY REFERENCES private.brilstash_full_releases(id) ON DELETE CASCADE,
  checked_at timestamptz NOT NULL CHECK (isfinite(checked_at))
);
ALTER TABLE private.brilstash_full_refreshes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.brilstash_full_refreshes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON private.brilstash_full_refreshes TO baci_brilstash_reader;
CREATE POLICY refresh_reader ON private.brilstash_full_refreshes
  FOR SELECT TO baci_brilstash_reader USING (true);

-- Called only by the database scheduler, without a partner or service key.
-- At most one current installation and one active release per merchant.
-- The scheduled default matches OGABASSEY_MERCHANT_ID in the staging schema.
CREATE FUNCTION private.refresh_brilstash_full(
  p_merchant uuid DEFAULT '6b5cb8a4-5575-456c-b936-8cdfae30db74'
) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE target record;
BEGIN
  FOR target IN
    SELECT r.id,r.installation_id,r.pilot_generation_id
    FROM private.brilstash_full_releases r
    JOIN private.brilstash_installations i ON i.id=r.installation_id
    JOIN private.brilstash_credentials c ON c.installation_id=i.id AND c.id=r.credential_id
    JOIN private.brilstash_generations g ON g.installation_id=i.id AND g.id=r.pilot_generation_id
    WHERE i.merchant_id=p_merchant AND r.revoked_at IS NULL AND r.source_time <= statement_timestamp()
      AND i.admission='open' AND i.retired_at IS NULL
      AND i.active_generation_id=g.id AND g.payload_digest=r.pilot_digest
      AND i.serving_revision=r.serving_revision AND i.catalogue_revision=r.catalogue_revision
      AND i.credential_revision=r.credential_revision AND i.intended_credential_id=c.id
      AND c.revoked_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > statement_timestamp())
  LOOP
    IF private.brilstash_active_generation_is_eligible(target.installation_id,target.pilot_generation_id) IS NOT TRUE
       OR private.brilstash_live_refresh(target.installation_id,target.pilot_generation_id) IS NOT TRUE
       OR private.brilstash_full_inventory_ok(target.id) IS NOT TRUE THEN
      RAISE check_violation USING MESSAGE='BrilStash catalogue no longer matches live sources';
    END IF;
    INSERT INTO private.brilstash_full_refreshes AS previous(release_id,checked_at)
    VALUES (target.id,statement_timestamp())
    ON CONFLICT (release_id) DO UPDATE SET checked_at=excluded.checked_at
    WHERE previous.checked_at < excluded.checked_at;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION private.refresh_brilstash_full(uuid) FROM PUBLIC,anon,authenticated,service_role,baci_brilstash_reader;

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
    AND r.source_time <= statement_timestamp()
    AND (r.source_time > statement_timestamp() - interval '26 hours' OR EXISTS (
      SELECT FROM private.brilstash_full_refreshes f WHERE f.release_id=r.id
        AND f.checked_at >= r.source_time AND f.checked_at <= statement_timestamp()
        AND f.checked_at > statement_timestamp() - interval '26 hours'
    ));
  IF NOT FOUND OR private.brilstash_full_inventory_ok(snapshot.id) IS NOT TRUE THEN RETURN '{"status":"unavailable"}'::jsonb; END IF;
  total := jsonb_array_length(snapshot.products);
  start_at := (p_page::bigint - 1)*100;
  IF start_at >= total THEN RETURN '{"status":"invalid_query"}'::jsonb; END IF;
  RETURN jsonb_build_object('status','ok','generationId',snapshot.id,'credentialId',snapshot.credential_id,
    'payloadDigest',snapshot.digest,'totalCount',total,'totalPages',(total+99)/100,
    'products',(SELECT jsonb_agg(item ORDER BY ord) FROM jsonb_array_elements(snapshot.products)
      WITH ORDINALITY AS rows(item,ord) WHERE ord > start_at AND ord <= start_at+100));
END $$;

-- Replay databases without pg_cron can run the same check directly.
DO $$
BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
    PERFORM cron.schedule('brilstash-full-hourly','17 * * * *','SELECT private.refresh_brilstash_full();');
  ELSE
    RAISE WARNING 'BrilStash hourly scheduler unavailable; check pg_cron before release';
  END IF;
END $$;
