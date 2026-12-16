-- Persist the customer-selected assurance plan on order_items and cap
-- stored coverage_amount for fixed-tier Sovereign Trust plans on activation.

ALTER TABLE "public"."order_items"
  ADD COLUMN IF NOT EXISTS "assurance_plan_id" "text";

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'order_items_assurance_plan_id_check'
      AND conrelid = 'public.order_items'::regclass
  ) THEN
    ALTER TABLE "public"."order_items"
      ADD CONSTRAINT "order_items_assurance_plan_id_check"
      CHECK (
        "assurance_plan_id" IS NULL
        OR "assurance_plan_id" IN (
          'flexiguard_mini',
          'flexiguard',
          'flexiguard_plus',
          'primeprotect',
          'primeprotect_plus',
          'gadget_v2',
          'laptop_basic'
        )
      );
  END IF;
END $$;

-- Surgically patch private.create_storefront_order_unchecked to persist
-- validated assurance_plan_id onto public.order_items.
DO $patch_create_order$
DECLARE
  v_definition text;
  v_anchors text[] := ARRAY[
    $old$    offer_labels_snapshotted BOOLEAN,
    line_ordinal INTEGER
  ) ON COMMIT DROP;$old$,
    $old$    offer_id, offer_condition, offer_grade, offer_condition_notes,
    offer_labels_snapshotted,
    line_ordinal
  )
  SELECT$old$,
    $old$    offer.id IS NOT NULL,
    r.line_ordinal
  FROM ($old$,
    $old$      GREATEST(COALESCE((item->>'assurance_fee')::numeric, 0), 0) AS assurance_fee,
      CASE
        WHEN item->>'__baci_line_ordinal' !~ '^[0-9]+$' THEN NULL$old$,
    $old$    has_assurance,
    assurance_fee,
    variant_attributes,$old$,
    $old$    t.has_assurance,
    t.assurance_fee,
    COALESCE(t.variant_attributes, '{}'::jsonb),$old$
  ];
  v_replacements text[] := ARRAY[
    $new$    offer_labels_snapshotted BOOLEAN,
    assurance_plan_id TEXT,
    line_ordinal INTEGER
  ) ON COMMIT DROP;$new$,
    $new$    offer_id, offer_condition, offer_grade, offer_condition_notes,
    offer_labels_snapshotted,
    assurance_plan_id,
    line_ordinal
  )
  SELECT$new$,
    $new$    offer.id IS NOT NULL,
    r.assurance_plan_id,
    r.line_ordinal
  FROM ($new$,
    $new$      GREATEST(COALESCE((item->>'assurance_fee')::numeric, 0), 0) AS assurance_fee,
      CASE
        WHEN COALESCE((item->>'has_assurance')::boolean, false)
          AND NULLIF(btrim(item->>'assurance_plan_id'), '') IN (
            'flexiguard_mini',
            'flexiguard',
            'flexiguard_plus',
            'primeprotect',
            'primeprotect_plus',
            'gadget_v2',
            'laptop_basic'
          )
        THEN NULLIF(btrim(item->>'assurance_plan_id'), '')
        ELSE NULL
      END AS assurance_plan_id,
      CASE
        WHEN item->>'__baci_line_ordinal' !~ '^[0-9]+$' THEN NULL$new$,
    $new$    has_assurance,
    assurance_fee,
    assurance_plan_id,
    variant_attributes,$new$,
    $new$    t.has_assurance,
    t.assurance_fee,
    t.assurance_plan_id,
    COALESCE(t.variant_attributes, '{}'::jsonb),$new$
  ];
  v_index integer;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(p.oid) INTO STRICT v_definition
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private' AND p.proname = 'create_storefront_order_unchecked'
    AND p.pronargs = 24;

  v_definition := pg_catalog.replace(v_definition, E'\r\n', E'\n');

  IF pg_catalog.strpos(v_definition, 'assurance_plan_id') > 0 THEN
    RETURN;
  END IF;

  FOR v_index IN 1..pg_catalog.array_length(v_anchors, 1) LOOP
    IF (pg_catalog.length(v_definition) - pg_catalog.length(pg_catalog.replace(v_definition, v_anchors[v_index], '')))
       / pg_catalog.length(v_anchors[v_index]) <> 1 THEN
      RAISE EXCEPTION 'create_storefront_order assurance_plan_id anchor % missing or ambiguous', v_index;
    END IF;
    v_definition := pg_catalog.replace(v_definition, v_anchors[v_index], v_replacements[v_index]);
  END LOOP;

  EXECUTE v_definition;
END;
$patch_create_order$;

-- Surgically patch public.claim_customer_insurance_activation to read
-- oi.assurance_plan_id and cap coverage_amount for fixed-tier plans.
DO $patch_claim_activation$
DECLARE
  v_definition text;
  v_anchors text[] := ARRAY[
    $old$  v_premium numeric(12,2);
  v_provider text;
  v_policy_type text;$old$,
    $old$  SELECT
    oi.id,
    oi.price,
    oi.assurance_fee,
    oi.has_assurance
  INTO v_item$old$,
    $old$  v_premium := COALESCE(
    NULLIF(v_item.assurance_fee, 0),
    pg_catalog.round(COALESCE(v_item.price, 0) * 0.05, 2)
  );$old$,
    $old$        coverage_amount = COALESCE(v_item.price, 0),
        premium_amount = v_premium,$old$,
    $old$      coverage_amount = COALESCE(v_item.price, 0),
      premium_amount = v_premium,$old$,
    $old$    p_reference_id,
    COALESCE(v_item.price, 0),
    v_premium,$old$
  ];
  v_replacements text[] := ARRAY[
    $new$  v_coverage_amount numeric(12,2);
  v_premium numeric(12,2);
  v_provider text;
  v_policy_type text;$new$,
    $new$  SELECT
    oi.id,
    oi.price,
    oi.assurance_fee,
    oi.has_assurance,
    oi.assurance_plan_id
  INTO v_item$new$,
    $new$  v_premium := COALESCE(
    NULLIF(v_item.assurance_fee, 0),
    pg_catalog.round(COALESCE(v_item.price, 0) * 0.05, 2)
  );
  v_coverage_amount := CASE v_item.assurance_plan_id
    WHEN 'flexiguard_mini' THEN LEAST(COALESCE(v_item.price, 0), 50000)
    WHEN 'flexiguard' THEN LEAST(COALESCE(v_item.price, 0), 100000)
    WHEN 'flexiguard_plus' THEN LEAST(COALESCE(v_item.price, 0), 150000)
    WHEN 'primeprotect' THEN LEAST(COALESCE(v_item.price, 0), 200000)
    WHEN 'primeprotect_plus' THEN LEAST(COALESCE(v_item.price, 0), 400000)
    ELSE COALESCE(v_item.price, 0)
  END;$new$,
    $new$        coverage_amount = v_coverage_amount,
        premium_amount = v_premium,$new$,
    $new$      coverage_amount = v_coverage_amount,
      premium_amount = v_premium,$new$,
    $new$    p_reference_id,
    v_coverage_amount,
    v_premium,$new$
  ];
  v_index integer;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(p.oid) INTO STRICT v_definition
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'claim_customer_insurance_activation'
    AND p.pronargs = 6;

  v_definition := pg_catalog.replace(v_definition, E'\r\n', E'\n');

  IF pg_catalog.strpos(v_definition, 'v_coverage_amount') > 0 THEN
    RETURN;
  END IF;

  FOR v_index IN 1..pg_catalog.array_length(v_anchors, 1) LOOP
    IF (pg_catalog.length(v_definition) - pg_catalog.length(pg_catalog.replace(v_definition, v_anchors[v_index], '')))
       / pg_catalog.length(v_anchors[v_index]) <> 1 THEN
      RAISE EXCEPTION 'claim_customer_insurance_activation coverage cap anchor % missing or ambiguous', v_index;
    END IF;
    v_definition := pg_catalog.replace(v_definition, v_anchors[v_index], v_replacements[v_index]);
  END LOOP;

  EXECUTE v_definition;
END;
$patch_claim_activation$;

ALTER TABLE "public"."order_insurance_policies"
  ADD COLUMN IF NOT EXISTS "last_renewal_idempotency_key" "text",
  ADD COLUMN IF NOT EXISTS "last_renewal_status" "text",
  ADD COLUMN IF NOT EXISTS "last_renewal_request_id" "text";

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'order_insurance_policies_last_renewal_status_check'
      AND conrelid = 'public.order_insurance_policies'::regclass
  ) THEN
    ALTER TABLE "public"."order_insurance_policies"
      ADD CONSTRAINT "order_insurance_policies_last_renewal_status_check"
      CHECK (
        "last_renewal_status" IS NULL
        OR "last_renewal_status" IN ('pending', 'completed', 'failed')
      );
  END IF;
END $$;
