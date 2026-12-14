-- Explicit NULL withholds a section. The listing still needs a reviewed
-- facts revision, evidence and an exact match to the approved projection.
ALTER TABLE private.brilstash_listing_facts
  ALTER COLUMN specifications DROP NOT NULL,
  ALTER COLUMN box_contents DROP NOT NULL,
  ALTER COLUMN warranty DROP NOT NULL;

-- Match the pilot schema. Model numbers require an approved source before export.
CREATE OR REPLACE FUNCTION private.brilstash_payload_has_wire_shape(p_payload jsonb)
RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = '' AS $$
DECLARE item jsonb;
DECLARE image jsonb;
DECLARE field text;
BEGIN
  FOR item IN SELECT value FROM jsonb_array_elements(p_payload) LOOP
    IF jsonb_typeof(item) <> 'object' OR EXISTS (
      SELECT 1 FROM jsonb_object_keys(item) AS keys(key)
      WHERE key NOT IN ('external_id', 'product_url', 'title', 'description', 'category',
        'price_naira', 'stock_quantity', 'images', 'brand')
    ) THEN RETURN false; END IF;
    FOREACH field IN ARRAY ARRAY['external_id', 'product_url', 'title', 'description',
      'category', 'brand'] LOOP
      IF field IN ('brand', 'description') AND NOT (item ? field) THEN CONTINUE; END IF;
      IF jsonb_typeof(item->field) IS DISTINCT FROM 'string'
        OR btrim(item->>field) = '' OR item->>field ~ '[<>[:cntrl:]]'
      THEN RETURN false; END IF;
    END LOOP;
    IF item->>'product_url' !~* '^https://[a-z0-9.-]+(:[0-9]{1,5})?([/?]|$)'
      OR substring(lower(item->>'product_url') FROM '^https://[a-z0-9.-]+:([0-9]{1,5})[/?]?')::integer > 65535
      OR item->>'product_url' ~ '[#[:space:][:cntrl:]]' OR strpos(item->>'product_url', chr(92)) > 0
      OR
      jsonb_typeof(item->'price_naira') IS DISTINCT FROM 'number' OR
      jsonb_typeof(item->'stock_quantity') IS DISTINCT FROM 'number' OR
      jsonb_typeof(item->'images') IS DISTINCT FROM 'array'
    THEN RETURN false; END IF;
    IF (item->>'price_naira')::numeric NOT BETWEEN 0.01 AND 9007199254740991
      OR (item->>'stock_quantity')::numeric NOT BETWEEN 0 AND 9007199254740991
      OR (item->>'stock_quantity')::numeric <> trunc((item->>'stock_quantity')::numeric)
      OR jsonb_array_length(item->'images') NOT BETWEEN 1 AND 10
    THEN RETURN false; END IF;
    FOR image IN SELECT value FROM jsonb_array_elements(item->'images') LOOP
      IF jsonb_typeof(image) <> 'object'
        OR jsonb_typeof(image->'url') IS DISTINCT FROM 'string'
        OR image - 'url' <> '{}'::jsonb
        OR image->>'url' !~ '^https://[^/?#@]+([/?]|$)'
        OR image->>'url' ~ '[#[:space:][:cntrl:]]' OR strpos(image->>'url', chr(92)) > 0
      THEN RETURN false; END IF;
    END LOOP;
  END LOOP;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION private.brilstash_candidate_display_is_authoritative(
  p_merchant_id uuid, p_payload jsonb, p_rows jsonb
)
RETURNS boolean LANGUAGE sql STABLE STRICT SET search_path = '' AS $$
  SELECT NOT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_payload) item
    LEFT JOIN jsonb_array_elements(p_rows) source ON source->>'externalId' = item->>'external_id'
    CROSS JOIN LATERAL (
      SELECT substring(item->>'product_url' FROM '^https://([a-z0-9.-]+)/') AS hostname,
        private.brilstash_source_product_url_suffix(source) AS suffix,
        CASE source->>'condition'
          WHEN 'new' THEN 'New' WHEN 'used' THEN 'Used' WHEN 'uk_used' THEN 'UK Used'
          WHEN 'open_box' THEN 'Open Box' WHEN 'refurbished' THEN 'Refurbished'
        END AS condition_label,
        private.brilstash_normalize_facts(source->'approvedFacts'->>'specifications') AS specifications,
        private.brilstash_normalize_facts(source->'approvedFacts'->>'boxContents') AS box,
        private.brilstash_normalize_facts(source->'approvedFacts'->>'warranty') AS warranty
    ) display
    WHERE source IS NULL
      OR display.hostname IS NULL OR display.suffix IS NULL
      OR NOT private.brilstash_host_belongs_to_merchant(p_merchant_id, display.hostname)
      OR item->>'product_url' IS DISTINCT FROM (
        'https://' || display.hostname || display.suffix
      )
      OR display.condition_label IS NULL
      OR jsonb_typeof(source->'approvedFacts') IS DISTINCT FROM 'object'
      OR NOT (source->'approvedFacts' ?& ARRAY['specifications','boxContents','warranty'])
      OR display.specifications = '' OR display.box = '' OR display.warranty = ''
      OR item->>'title' IS DISTINCT FROM private.brilstash_sanitize_display(source->>'name')
      OR item->>'description' IS DISTINCT FROM CASE
        WHEN coalesce(display.specifications,display.box,display.warranty) IS NULL THEN NULL
        ELSE concat('Condition: ', display.condition_label, '.',
          ' Specifications: ' || display.specifications || '.',
          ' Box contents: ' || display.box || '.',
          ' Warranty: ' || display.warranty || '.')
        END
      OR item->>'brand' IS DISTINCT FROM NULLIF(private.brilstash_sanitize_display(source->>'brand'), '')
      OR item ? 'model_number'
  )
$$;
