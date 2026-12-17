-- Operator-only SELECT. A single statement pins products, selections, media and
-- the approved pilot together. No grants, staging writes or public RPCs.
WITH scope AS MATERIALIZED (
  SELECT i.id, i.merchant_id, g.payload, g.payload_digest
  FROM private.brilstash_installations i
  JOIN public.merchants m ON m.id=i.merchant_id
  JOIN private.brilstash_generations g ON g.installation_id=i.id AND g.id=i.active_generation_id
  WHERE i.id=:'installation'::uuid AND m.slug='ogabassey'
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
) batch;
