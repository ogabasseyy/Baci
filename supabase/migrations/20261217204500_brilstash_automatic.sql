-- Operator opt-in. The deployment pins the initial release. The reader can
-- extend a download lease, never choose a successor or change the root.
CREATE TABLE private.brilstash_rotation (
 installation_id uuid PRIMARY KEY REFERENCES private.brilstash_installations(id),
 root text UNIQUE NOT NULL REFERENCES private.brilstash_full_releases(digest),
 current_digest text UNIQUE NOT NULL REFERENCES private.brilstash_full_releases(digest),
 quiet_until timestamptz NOT NULL DEFAULT clock_timestamp()+interval '1 hour',
 leased boolean NOT NULL DEFAULT true,
 downloaded boolean NOT NULL DEFAULT true
);
ALTER TABLE private.brilstash_rotation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.brilstash_rotation FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,UPDATE(quiet_until,leased,downloaded) ON private.brilstash_rotation TO baci_brilstash_reader;
CREATE POLICY rotation_reader ON private.brilstash_rotation TO baci_brilstash_reader USING(true) WITH CHECK(true);

-- Distinct from a manual drain receipt. Only the operator may record
-- an automatic transition under the scheduled feed policy.
CREATE TABLE private.brilstash_rollovers (
 previous_digest text PRIMARY KEY REFERENCES private.brilstash_full_releases(digest),
 next_digest text UNIQUE NOT NULL REFERENCES private.brilstash_full_releases(digest) DEFERRABLE INITIALLY DEFERRED,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE private.brilstash_rollovers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.brilstash_rollovers FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION private.require_brilstash_full_drain() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE prior private.brilstash_full_releases%ROWTYPE;
BEGIN
  PERFORM 1 FROM private.brilstash_installations WHERE id=NEW.installation_id FOR UPDATE;
  SELECT * INTO prior FROM private.brilstash_full_releases
    WHERE installation_id=NEW.installation_id ORDER BY released_at DESC, id DESC LIMIT 1;
  IF FOUND AND (prior.revoked_at IS NULL OR NEW.released_at <= prior.released_at OR (NOT EXISTS (
    SELECT FROM private.brilstash_full_drains d
    WHERE d.previous_digest=prior.digest AND d.next_digest=NEW.digest
      AND d.recorded_at >= prior.revoked_at AND d.recorded_at <= clock_timestamp()
  ) AND NOT EXISTS (
    SELECT FROM private.brilstash_rollovers a JOIN private.brilstash_rotation b
      ON b.installation_id=NEW.installation_id AND b.current_digest=a.previous_digest
    WHERE a.previous_digest=prior.digest AND a.next_digest=NEW.digest
      AND a.recorded_at>=prior.revoked_at AND b.quiet_until<=a.recorded_at
  ))) THEN RAISE check_violation USING MESSAGE='BrilStash pull drain required'; END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.read_brilstash_full_page(p_bearer text,p_page integer,p_limit integer,p_min_price numeric,p_digest text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE pilot jsonb := public.read_brilstash_page(p_bearer,1,100,250000);
DECLARE snapshot private.brilstash_full_releases%ROWTYPE;
DECLARE rotation private.brilstash_rotation%ROWTYPE;
DECLARE requested text := split_part(p_digest,':',2);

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
  IF p_digest LIKE '%:%' THEN
    IF p_digest !~ '^[a-f0-9]{64}:[a-f0-9]{64}$' THEN RETURN '{"status":"invalid_query"}'::jsonb; END IF;
    p_digest:=split_part(p_digest,':',1);
  END IF;
  SELECT a.* INTO rotation FROM private.brilstash_rotation a
    JOIN private.brilstash_full_releases initial ON initial.digest=a.root AND initial.installation_id=a.installation_id
    JOIN private.brilstash_full_releases active ON active.installation_id=a.installation_id AND active.digest=a.current_digest AND active.revoked_at IS NULL
    JOIN private.brilstash_credentials auth ON auth.installation_id=a.installation_id AND auth.id=(pilot->>'credentialId')::uuid
    WHERE initial.pilot_generation_id=(pilot->>'generationId')::uuid;
  IF requested<>'' AND requested IS DISTINCT FROM coalesce(rotation.current_digest,p_digest)
  THEN RETURN '{"status":"invalid_query"}'::jsonb; END IF;
  IF rotation.root IS NOT NULL AND (rotation.root IS DISTINCT FROM p_digest OR
    (p_page>1 AND (NOT rotation.leased OR rotation.quiet_until<=clock_timestamp())))
  THEN RETURN '{"status":"unavailable"}'::jsonb; END IF;
  SELECT r.* INTO snapshot FROM private.brilstash_full_releases r
  JOIN private.brilstash_installations i ON i.id=r.installation_id
    AND i.active_generation_id=r.pilot_generation_id AND i.intended_credential_id=r.credential_id
    AND i.serving_revision=r.serving_revision AND i.credential_revision=r.credential_revision
    AND i.catalogue_revision=r.catalogue_revision AND i.admission='open' AND i.retired_at IS NULL
  WHERE r.digest=coalesce(rotation.current_digest,p_digest) AND (rotation.root IS NULL OR rotation.installation_id=i.id) AND r.revoked_at IS NULL AND r.pilot_digest=pilot->>'payloadDigest'
    AND r.pilot_generation_id=(pilot->>'generationId')::uuid AND r.credential_id=(pilot->>'credentialId')::uuid
    -- Revalidate all eligibility predicates in this one statement snapshot.
    AND public.read_brilstash_page(p_bearer,1,100,250000)=pilot
    AND EXISTS (SELECT FROM private.brilstash_credentials c WHERE c.installation_id=i.id
       AND c.id=r.credential_id AND c.bearer_digest=sha256(convert_to(p_bearer,'UTF8'))
       AND c.revoked_at IS NULL AND (c.expires_at IS NULL OR c.expires_at>statement_timestamp()))
    AND private.brilstash_full_inventory_ok(r.id) IS TRUE
    AND r.source_time <= statement_timestamp()
    AND (r.source_time > statement_timestamp() - interval '26 hours' OR EXISTS (
      SELECT FROM private.brilstash_full_refreshes f WHERE f.release_id=r.id
        AND f.checked_at >= r.source_time AND f.checked_at <= statement_timestamp()
        AND f.checked_at > statement_timestamp() - interval '26 hours'
    ));
  IF NOT FOUND THEN RETURN '{"status":"unavailable"}'::jsonb; END IF;
  total := jsonb_array_length(snapshot.products);
  start_at := (p_page::bigint - 1)*100;
  IF start_at >= total THEN RETURN '{"status":"invalid_query"}'::jsonb; END IF;
  IF rotation.root IS NOT NULL THEN
    SELECT a.* INTO rotation FROM private.brilstash_rotation a
    WHERE a.installation_id=snapshot.installation_id AND a.root=p_digest AND a.current_digest=snapshot.digest FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN
      -- A concurrent page may hold the lease briefly. Revalidate after
      -- waiting without serializing the common uncontended path.
      SELECT a.* INTO rotation FROM private.brilstash_rotation a
      WHERE a.installation_id=snapshot.installation_id AND a.root=p_digest AND a.current_digest=snapshot.digest FOR UPDATE;
      IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM private.brilstash_full_releases r
  JOIN private.brilstash_installations i ON i.id=r.installation_id
    AND i.active_generation_id=r.pilot_generation_id AND i.intended_credential_id=r.credential_id
    AND i.serving_revision=r.serving_revision AND i.credential_revision=r.credential_revision
    AND i.catalogue_revision=r.catalogue_revision AND i.admission='open' AND i.retired_at IS NULL
  WHERE r.digest=coalesce(rotation.current_digest,p_digest) AND (rotation.root IS NULL OR rotation.installation_id=i.id) AND r.revoked_at IS NULL AND r.pilot_digest=pilot->>'payloadDigest'
    AND r.pilot_generation_id=(pilot->>'generationId')::uuid AND r.credential_id=(pilot->>'credentialId')::uuid
    -- Revalidate all eligibility predicates in this one statement snapshot.
    AND public.read_brilstash_page(p_bearer,1,100,250000)=pilot
    AND EXISTS (SELECT FROM private.brilstash_credentials c WHERE c.installation_id=i.id
       AND c.id=r.credential_id AND c.bearer_digest=sha256(convert_to(p_bearer,'UTF8'))
       AND c.revoked_at IS NULL AND (c.expires_at IS NULL OR c.expires_at>clock_timestamp()))
    AND private.brilstash_full_inventory_ok(r.id) IS TRUE
    AND r.source_time <= clock_timestamp()
    AND (r.source_time > clock_timestamp() - interval '26 hours' OR EXISTS (
      SELECT FROM private.brilstash_full_refreshes f WHERE f.release_id=r.id
        AND f.checked_at >= r.source_time AND f.checked_at <= clock_timestamp()
        AND f.checked_at > clock_timestamp() - interval '26 hours'
    )) AND r.id=snapshot.id)
      THEN RETURN '{"status":"unavailable"}'::jsonb; END IF;
    END IF;
    IF (p_page>1 AND (NOT rotation.leased OR rotation.quiet_until<=clock_timestamp()))
    THEN RETURN '{"status":"unavailable"}'::jsonb; END IF;
    -- Bearer-only pulls can overlap. No last page proves another pull has
    -- finished. Retain the full protection period for every successful read.
    UPDATE private.brilstash_rotation SET leased=true,downloaded=true,quiet_until=clock_timestamp()+interval '1 hour'
    WHERE installation_id=rotation.installation_id;
  END IF;
  RETURN (SELECT CASE WHEN rotation.root IS NOT NULL AND rotation.root<>snapshot.digest
    THEN jsonb_build_object('root',rotation.root,'snapshot',result.page) ELSE result.page END
  FROM (SELECT jsonb_build_object('status','ok','generationId',snapshot.id,'credentialId',snapshot.credential_id,
    'payloadDigest',snapshot.digest,'totalCount',total,'totalPages',(total+99)/100,
    'products',(SELECT jsonb_agg(item ORDER BY ord) FROM jsonb_array_elements(snapshot.products)
      WITH ORDINALITY AS rows(item,ord) WHERE ord > start_at AND ord <= start_at+100)) AS page) result);
END $$;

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
      OR jsonb_typeof(item->'stock_quantity') IS DISTINCT FROM 'number' OR (item->>'stock_quantity')::numeric < 0
      OR (item->>'stock_quantity')::numeric <> trunc((item->>'stock_quantity')::numeric)
      OR ((item->>'stock_quantity')::numeric=0 AND NOT EXISTS (
        SELECT FROM private.brilstash_rollovers WHERE next_digest=reviewed_digest))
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

CREATE TABLE private.brilstash_identity_history (
 installation_id uuid NOT NULL, external_id text NOT NULL, identity_hash text NOT NULL,
 PRIMARY KEY(installation_id,external_id)
);
ALTER TABLE private.brilstash_identity_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.brilstash_identity_history FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO private.brilstash_identity_history
 -- Quarantine conflicting historical identities. The sentinel cannot match
 -- any SHA-256 so the trigger refuses their reuse without operator repair.
 SELECT installation_id,x.key,CASE WHEN count(DISTINCT x.value)=1 THEN min(x.value) ELSE 'conflict' END
 FROM private.brilstash_full_releases r CROSS JOIN LATERAL jsonb_each_text(r.identities) x
 GROUP BY installation_id,x.key;
CREATE FUNCTION private.brilstash_index_release() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 INSERT INTO private.brilstash_identity_history
 SELECT NEW.installation_id,x.key,x.value FROM jsonb_each_text(NEW.identities) x
 ON CONFLICT DO NOTHING;
 IF EXISTS (SELECT FROM jsonb_each_text(NEW.identities) x JOIN private.brilstash_identity_history h
 ON h.installation_id=NEW.installation_id AND h.external_id=x.key WHERE h.identity_hash IS DISTINCT FROM x.value)
 THEN RAISE EXCEPTION 'BrilStash identity changed'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.brilstash_index_release() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER brilstash_index_release AFTER INSERT ON private.brilstash_full_releases
FOR EACH ROW EXECUTE FUNCTION private.brilstash_index_release();

CREATE FUNCTION private.brilstash_window_open() RETURNS boolean LANGUAGE sql VOLATILE SET search_path='' AS $$
 SELECT t>=time '00:30' AND t<time '22:40' FROM (SELECT (clock_timestamp() AT TIME ZONE 'UTC')::time AS t) current_clock
$$;
REVOKE ALL ON FUNCTION private.brilstash_window_open() FROM PUBLIC,anon,authenticated,service_role;

-- Re-evaluate previously published selections at the price floor, including
-- offers and variant overrides. A stale export cannot withdraw a live item.
CREATE FUNCTION private.brilstash_withdrawals_ok(release_id uuid,successor_ids jsonb)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
WITH scope AS MATERIALIZED (
  SELECT r.installation_id, i.merchant_id, r.identities, r.products, g.payload AS pilot
  FROM private.brilstash_full_releases r
  JOIN private.brilstash_installations i ON i.id=r.installation_id
  JOIN private.brilstash_generations g ON g.installation_id=i.id AND g.id=r.pilot_generation_id
  WHERE r.id=release_id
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
), available AS MATERIALIZED (
  SELECT 'baci-' || encode(sha256(convert_to('["' || i.installation_id::text || '","' ||
    s.kind || ':' || s.id::text || '"]','UTF8')),'hex') AS external_id
  FROM sources s CROSS JOIN scope i WHERE s.price>=250000 OR s.price IS NULL
)
SELECT NOT EXISTS (SELECT FROM available a CROSS JOIN scope i
 WHERE i.identities ? a.external_id AND NOT (successor_ids ? a.external_id))
$$;
REVOKE ALL ON FUNCTION private.brilstash_withdrawals_ok(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Same projection as brilstash-full-source.sql. Validate again in the
-- statement that checks the installed inventory after all lock waits.
CREATE FUNCTION private.brilstash_source_fingerprint(p_installation uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
 RETURN (SELECT encode(sha256(convert_to((jsonb_build_object-'sourceTime')::text,'UTF8')),'hex') FROM (
-- Operator-only SELECT. A single statement pins products, selections, media and
-- the approved pilot together. No grants, staging writes or public RPCs.
WITH scope AS MATERIALIZED (
  SELECT i.id, i.merchant_id, g.payload, g.payload_digest
  FROM private.brilstash_installations i
  JOIN public.merchants m ON m.id=i.merchant_id
  JOIN private.brilstash_generations g ON g.installation_id=i.id AND g.id=i.active_generation_id
  WHERE i.id=p_installation::uuid AND m.slug='ogabassey'
    AND m.is_published AND m.payout_currency='NGN'
    AND private.brilstash_live_refresh(i.id,g.id)
    AND private.brilstash_active_generation_is_eligible(i.id,g.id)
), parents AS MATERIALIZED (
  SELECT p.id, p.merchant_id, p.slug, p.name, p.brand, p.condition, p.price,
    p.images, p.manage_stock, p.stock_quantity, p.stock, p.has_condition_offers,
    p.has_variants OR p.variant_model='sku_matrix' AS matrix, coalesce(c.name,secondary.name) AS category, p.color_images,
    coalesce(nullif(a.inventory_tracking_policy,'inherit'),
      nullif(p.inventory_tracking_policy,'inherit'),'off') AS policy
  FROM scope i JOIN public.products p ON p.merchant_id=i.merchant_id AND p.status='active'
  LEFT JOIN public.categories c ON c.id=p.category_id AND c.merchant_id=p.merchant_id AND c.is_active
  LEFT JOIN LATERAL (
    SELECT min(alt.name) name FROM public.product_categories pc
    JOIN public.categories alt ON alt.id=pc.category_id AND alt.merchant_id=p.merchant_id AND alt.is_active
    WHERE pc.product_id=p.id HAVING count(DISTINCT alt.id)=1
  ) secondary ON c.id IS NULL
  LEFT JOIN public.product_variants a ON a.id=p.inventory_anchor_variant_id
    AND a.merchant_id=p.merchant_id AND a.product_id=p.id AND a.is_inventory_anchor
), variants AS MATERIALIZED (
  SELECT p.id AS parent, v.id, coalesce(v.condition,p.condition) AS condition, coalesce(v.price_override,p.price) AS price,
    v.stock_quantity, coalesce(nullif(v.inventory_tracking_policy,'inherit'),p.policy) AS policy,
    v.attributes, to_jsonb(v.images) AS images, v.primary_image, count(*) OVER (PARTITION BY p.id) AS siblings
  FROM parents p JOIN public.product_variants v ON v.product_id=p.id
    AND v.merchant_id=p.merchant_id AND v.is_inventory_anchor IS NOT TRUE
    -- These optional visibility columns are absent in the current schema.
    AND (to_jsonb(v)->>'is_active') IS DISTINCT FROM 'false'
    AND to_jsonb(v)->>'archived_at' IS NULL AND to_jsonb(v)->>'deleted_at' IS NULL
    AND coalesce(to_jsonb(v)->>'status','active')='active'
), simple AS MATERIALIZED (
  SELECT p.* FROM parents p WHERE p.matrix IS NOT TRUE
    AND NOT EXISTS (SELECT 1 FROM variants v WHERE v.parent=p.id)
), selections AS (
  SELECT parent, 'variant' AS kind, id, condition, price, stock_quantity, policy,
    attributes, images, primary_image, siblings<=128 AS selectable FROM variants
  UNION ALL
  SELECT id,'product',id,condition,price,stock_quantity,policy,'{}',to_jsonb(images),NULL,true FROM simple
  UNION ALL
  SELECT p.id,'offer',o.id,o.condition,o.price,o.stock_quantity,p.policy,'{}',to_jsonb(o.images),NULL,
    private.brilstash_canonical_offer_condition(o.condition) IS NOT NULL
    AND private.brilstash_canonical_offer_condition(o.condition) IS DISTINCT FROM
      private.brilstash_canonical_offer_condition(p.condition)
  FROM simple p CROSS JOIN LATERAL (
    SELECT po.id, po.condition, po.price, po.stock_quantity, po.images
    FROM public.product_offers po WHERE po.product_id=p.id AND po.merchant_id=p.merchant_id
      AND po.status='active' ORDER BY po.condition,po.id LIMIT 16
  ) o WHERE p.has_condition_offers
), candidates AS (
  SELECT s.kind, s.id, s.parent, p.name, p.brand, p.slug, p.category, s.condition,
    p.condition AS "parentCondition", s.price, s.selectable,
    CASE WHEN s.policy='off' THEN
      CASE WHEN s.kind='offer' THEN s.stock_quantity
        WHEN p.manage_stock IS FALSE THEN NULL
        WHEN p.manage_stock AND NOT (s.kind='product' AND s.stock_quantity=0 AND coalesce(p.stock,0)>0)
          THEN s.stock_quantity END
    END AS inventory,
    (s.policy IN ('off','serialized_then_unlimited') AND s.kind<>'offer' AND p.manage_stock IS FALSE) AS "onDemand",
    coalesce((SELECT jsonb_object_agg(k,v) FROM jsonb_each(s.attributes) attrs(k,v)
      WHERE k IN ('ram','storage','processor','color','model','display','screen_size','sim_type',
        'platform','case_size','connectivity','graphics','size','capacity','resolution','year',
        'edition','region','band_size','gpu','os','series','band','configuration','charging_case','glass',
        'touchbar','keyboard','warranty','form_factor','display_type','chip_configuration','bundle') AND jsonb_typeof(v) IN ('string','number')), '{}') AS attributes,
    coalesce(media.urls,'[]') AS images,
    CASE WHEN media.urls IS NULL AND s.price>=250000 THEN ARRAY(
      SELECT url FROM (
        SELECT s.primary_image AS url, 1 rank
        UNION ALL SELECT public.feed_manifest_image_urls(s.images), 2
        UNION ALL SELECT public.feed_manifest_image_urls(p.color_images->(s.attributes->>'color')), 3
          WHERE s.kind='variant'
        UNION ALL SELECT public.feed_manifest_image_urls(to_jsonb(p.images)), 4
          WHERE s.kind='variant' AND nullif(trim(s.attributes->>'color'),'') IS NULL
      ) claimed WHERE url ~ '^https://cdn[.]ogabassey[.]com/core-assets/products/[a-zA-Z0-9_./-]+$'
        AND url NOT LIKE '%..%'
      GROUP BY url ORDER BY min(rank),url LIMIT 10
    ) ELSE ARRAY[]::text[] END AS fallback
  FROM selections s JOIN parents p ON p.id=s.parent
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(f.verified_url ORDER BY f.is_primary DESC,f.position,f.id) AS urls FROM (
      SELECT m.verified_url,m.is_primary,m.position,m.id
      FROM public.product_feed_images m
      WHERE m.product_id=p.id AND m.merchant_id=p.merchant_id AND m.status='verified'
        AND m.verified_url LIKE 'https://%'
        AND ((s.kind='variant' AND m.variant_id=s.id) OR
          (s.kind<>'variant' AND m.variant_id IS NULL AND EXISTS (
            SELECT 1 FROM public.feed_manifest_image_urls(s.images) claimed(url)
            WHERE claimed.url IN (m.source_url,m.verified_url))))
      ORDER BY m.is_primary DESC,m.position,m.id LIMIT 10
    ) f
  ) media ON s.price>=250000
  WHERE NOT EXISTS (SELECT 1 FROM private.brilstash_listings l JOIN scope i ON i.id=l.installation_id
    WHERE l.source_kind=s.kind AND l.source_id=s.id)
)
SELECT jsonb_build_object('merchantId',i.merchant_id,'installationId',i.id,
  'pilot',i.payload,'pilotDigest',i.payload_digest,'sourceTime',statement_timestamp(),
  'count',batch.n,'rows',batch.rows)
FROM scope i CROSS JOIN LATERAL (
  SELECT count(*) n, coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.kind,c.id),'[]'::jsonb) AS rows FROM candidates c
) batch
 ) exported);
END $$;
REVOKE ALL ON FUNCTION private.brilstash_source_fingerprint(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.rotate_brilstash(raw_stage text, expected text, checksum text, source_hash text)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE stage jsonb := raw_stage::jsonb;
DECLARE successor text := stage->>'digest';
DECLARE prior private.brilstash_full_releases%ROWTYPE;
DECLARE control private.brilstash_rotation%ROWTYPE;
DECLARE installed uuid;
BEGIN
 SELECT * INTO STRICT control FROM private.brilstash_rotation
 WHERE installation_id=(stage->>'installationId')::uuid AND current_digest=expected;
 SELECT * INTO STRICT prior FROM private.brilstash_full_releases
 WHERE installation_id=control.installation_id AND digest=expected AND revoked_at IS NULL;
 IF jsonb_typeof(stage->'identities') IS DISTINCT FROM 'object'
 OR jsonb_typeof(stage->'products') IS DISTINCT FROM 'array'
 OR EXISTS (
   WITH expanded AS (
    SELECT item->>'external_id' AS id FROM jsonb_array_elements(stage->'products') item
    WHERE NOT EXISTS (SELECT FROM private.brilstash_generations g
      CROSS JOIN LATERAL jsonb_array_elements(g.payload) pilot
      WHERE g.installation_id=prior.installation_id AND g.id=prior.pilot_generation_id
      AND pilot->>'external_id'=item->>'external_id')
   )
   SELECT FROM expanded FULL JOIN jsonb_each_text(stage->'identities') h ON h.key=expanded.id
   WHERE expanded.id IS NULL OR h.key IS NULL OR h.value IS NULL OR h.value !~ '^[0-9a-f]{64}$'
 ) THEN RAISE check_violation USING MESSAGE='BrilStash identity set mismatch'; END IF;
 IF (stage->>'sourceTime')::timestamptz <= prior.source_time
 OR (stage->>'sourceTime')::timestamptz < clock_timestamp()-interval '30 minutes'
 OR stage->>'pilotDigest' IS DISTINCT FROM prior.pilot_digest
 OR (SELECT count(*) FROM jsonb_object_keys(prior.identities) k WHERE NOT ((stage->'identities') ? k))
    * 10 > jsonb_array_length(prior.products)
 THEN RAISE EXCEPTION 'unsafe BrilStash change'; END IF;
 IF prior.products IS DISTINCT FROM stage->'products' OR prior.identities IS DISTINCT FROM stage->'identities' THEN
 IF NOT EXISTS(SELECT FROM private.brilstash_drain_policies WHERE installation_id=prior.installation_id
   AND (protected_until IS NULL OR protected_until<clock_timestamp())
   AND control.quiet_until-interval '1 hour'+make_interval(secs=>partner_drain_seconds+10+promotion_allowance_seconds)<=clock_timestamp() ) THEN RETURN 'deferred'; END IF;
 IF (control.downloaded AND control.quiet_until+interval '3 hours'>clock_timestamp()) OR control.quiet_until>clock_timestamp() OR NOT private.brilstash_window_open() THEN RETURN 'deferred'; END IF;
 END IF;
 PERFORM 1 FROM private.brilstash_full_releases WHERE id=prior.id AND revoked_at IS NULL FOR NO KEY UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Stale release'; END IF;
 IF prior.products=stage->'products' AND prior.identities=stage->'identities' THEN
   PERFORM private.refresh_brilstash_full((stage->>'merchantId')::uuid);
   IF private.brilstash_source_fingerprint(prior.installation_id) IS DISTINCT FROM source_hash
     OR NOT EXISTS (SELECT FROM private.brilstash_installations i
       JOIN private.brilstash_credentials c ON c.installation_id=i.id AND c.id=i.intended_credential_id
       WHERE i.id=prior.installation_id AND i.admission='open' AND i.retired_at IS NULL
       AND i.serving_revision=prior.serving_revision AND i.catalogue_revision=prior.catalogue_revision
       AND i.credential_revision=prior.credential_revision AND i.active_generation_id=prior.pilot_generation_id
       AND c.id=prior.credential_id AND c.revoked_at IS NULL AND (c.expires_at IS NULL OR c.expires_at>clock_timestamp()))
     OR source_hash IS NULL OR NOT EXISTS (SELECT FROM private.brilstash_full_refreshes WHERE release_id=prior.id AND checked_at=statement_timestamp())
   THEN RAISE EXCEPTION 'BrilStash release was not refreshed'; END IF;
   RETURN 'unchanged';
 END IF;
 PERFORM 1 FROM private.brilstash_installations WHERE id=prior.installation_id FOR UPDATE;
 -- Only a changed publication needs the lease lock. Re-read after
 -- locking the prior release so concurrent page extensions are observed.
 SELECT * INTO STRICT control FROM private.brilstash_rotation
 WHERE installation_id=prior.installation_id AND current_digest=expected FOR UPDATE;
 IF NOT EXISTS(SELECT FROM private.brilstash_drain_policies WHERE installation_id=prior.installation_id
   AND (protected_until IS NULL OR protected_until<clock_timestamp())
   AND control.quiet_until-interval '1 hour'+make_interval(secs=>partner_drain_seconds+10+promotion_allowance_seconds)<=clock_timestamp() FOR UPDATE) THEN RETURN 'deferred'; END IF;
 IF (control.downloaded AND control.quiet_until+interval '3 hours'>clock_timestamp()) OR control.quiet_until>clock_timestamp() OR NOT private.brilstash_window_open() THEN RETURN 'deferred'; END IF;
 IF NOT EXISTS (SELECT FROM private.brilstash_credentials c WHERE c.installation_id=prior.installation_id
   AND c.id=prior.credential_id AND c.revoked_at IS NULL AND (c.expires_at IS NULL OR c.expires_at>clock_timestamp()) FOR UPDATE)
 THEN RAISE check_violation USING MESSAGE='Stale BrilStash withdrawal or credential'; END IF;
 UPDATE private.brilstash_full_releases SET revoked_at=clock_timestamp() WHERE id=prior.id;
 INSERT INTO private.brilstash_rollovers(previous_digest,next_digest) VALUES (expected,successor);
 installed:=private.release_brilstash_full(raw_stage,successor,checksum,prior.readiness_ref);
 IF NOT EXISTS (
   SELECT FROM private.brilstash_full_releases r WHERE r.id=installed
   AND private.brilstash_source_fingerprint(prior.installation_id)=source_hash
   AND private.brilstash_withdrawals_ok(prior.id,stage->'identities') IS TRUE
   AND private.brilstash_full_inventory_ok(installed) IS TRUE
   AND private.brilstash_live_refresh(r.installation_id,r.pilot_generation_id) IS TRUE
   AND r.credential_id=prior.credential_id AND r.credential_revision=prior.credential_revision
   AND r.serving_revision=prior.serving_revision AND r.catalogue_revision=prior.catalogue_revision
   AND r.pilot_generation_id=prior.pilot_generation_id)
 THEN RAISE EXCEPTION 'BrilStash validation failed'; END IF;
 IF EXISTS (SELECT FROM private.brilstash_credentials c WHERE c.id=prior.credential_id AND c.installation_id=prior.installation_id
     AND c.expires_at<=clock_timestamp()) THEN RAISE check_violation USING MESSAGE='Expired BrilStash credential'; END IF;
 IF (stage->>'sourceTime')::timestamptz <= clock_timestamp()-interval '30 minutes' THEN RAISE EXCEPTION 'Expired automatic snapshot'; END IF;
 IF NOT private.brilstash_window_open() THEN RAISE EXCEPTION 'BrilStash window closed'; END IF;
 UPDATE private.brilstash_rotation SET current_digest=successor,leased=false,downloaded=false WHERE installation_id=prior.installation_id;
 RETURN 'published';
END $$;
REVOKE ALL ON FUNCTION private.rotate_brilstash(text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE private.brilstash_uploads (
 upload_id uuid NOT NULL, offset_bytes integer NOT NULL, chunk bytea NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(upload_id,offset_bytes)
);
ALTER TABLE private.brilstash_uploads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.brilstash_uploads FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
   PERFORM cron.schedule('brilstash-upload-cleanup','47 * * * *',
     $job$DELETE FROM private.brilstash_uploads WHERE created_at<now()-interval '2 hours'$job$);
 END IF;
END $$;

-- The same stock checks apply to publication, hourly renewal and every read.
CREATE FUNCTION private.brilstash_candidate_inventory_ok(release_id uuid,candidate_products jsonb,candidate_ids jsonb)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
WITH scope AS MATERIALIZED (
  SELECT r.installation_id, i.merchant_id, coalesce(candidate_ids,r.identities) AS identities, coalesce(candidate_products,r.products) AS products, g.payload AS pilot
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
         WHEN s.manage_stock AND s.policy='off' AND NOT (s.kind='product' AND s.stock_quantity=0 AND coalesce(parent_product.stock,0)>0)
         THEN s.stock_quantity END AS units, (s.attributes IS NULL OR jsonb_typeof(s.attributes)='object') AS valid_attributes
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
      AND ((item->>'stock_quantity')::numeric>0 OR a.units=0)
      AND a.price = (item->>'price_naira')::numeric AND a.product_url = (item->>'product_url')
      AND a.expected_title=item->>'title'
      AND a.identity_hash = (i.identities->>a.external_id)) IS NOT TRUE
)
$$;
REVOKE ALL ON FUNCTION private.brilstash_candidate_inventory_ok(uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION private.brilstash_full_inventory_ok(release_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT private.brilstash_candidate_inventory_ok(release_id,NULL,NULL)
$$;
REVOKE ALL ON FUNCTION private.brilstash_full_inventory_ok(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.brilstash_full_inventory_ok(uuid) TO baci_brilstash_reader;
