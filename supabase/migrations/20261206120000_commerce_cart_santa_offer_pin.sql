-- Persist authoritative one-unit Santa offer pins on canonical shared cart lines
-- and enforce quantity = 1 across cart writers, handoffs, checkout review, and order binding.

ALTER TABLE public.commerce_cart_lines
  ADD COLUMN IF NOT EXISTS is_santa_offer boolean NOT NULL DEFAULT false;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conname = 'commerce_cart_lines_santa_offer_qty_check'
      AND conrelid = 'public.commerce_cart_lines'::regclass
  ) THEN
    ALTER TABLE public.commerce_cart_lines
      ADD CONSTRAINT commerce_cart_lines_santa_offer_qty_check
      CHECK (NOT is_santa_offer OR quantity = 1);
  END IF;
END $constraint$;

-- 1. Input line parser: validate isSantaOffer type and enforce quantity = 1.
DO $repair$
DECLARE
  definition text;
  old text;
  replacement text;
BEGIN
  definition := pg_catalog.pg_get_functiondef('public.commerce_cart_parse_input_line(jsonb)'::regprocedure);
  IF position('isSantaOffer' IN definition) > 0 THEN RETURN; END IF;

  old := $old$IF p_line ? 'hasAssurance' AND jsonb_typeof(p_line->'hasAssurance') <> 'boolean' THEN RETURN NEXT; RETURN; END IF;$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin parse hasAssurance source mismatch';
  END IF;
  replacement := old || E'\n  IF p_line ? ''isSantaOffer'' AND jsonb_typeof(p_line->''isSantaOffer'') <> ''boolean'' THEN RETURN NEXT; RETURN; END IF;';
  definition := replace(definition, old, replacement);

  old := $old$IF pi_quantity < 1 OR pi_quantity > 10 THEN pi_product := NULL; RETURN NEXT; RETURN; END IF;$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin parse quantity source mismatch';
  END IF;
  replacement := old || E'\n  IF coalesce((p_line ->> ''isSantaOffer'')::boolean, false) AND pi_quantity <> 1 THEN pi_product := NULL; RETURN NEXT; RETURN; END IF;';
  definition := replace(definition, old, replacement);

  EXECUTE definition;
END $repair$;

-- 2. Snapshot serializer: include isSantaOffer on committed lines.
DO $repair$
DECLARE
  definition text;
  old text;
BEGIN
  definition := pg_catalog.pg_get_functiondef('public.commerce_cart_assemble_state(uuid,uuid)'::regprocedure);
  IF position('''isSantaOffer''' IN definition) > 0 THEN RETURN; END IF;

  old := $old$        'hasAssurance', l.has_assurance,$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin assemble state source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$        'isSantaOffer', l.is_santa_offer,
        'hasAssurance', l.has_assurance,$new$
  );
  EXECUTE definition;
END $repair$;

-- 3. Checkout review builder: project isSantaOffer and fail offer_ok if quantity <> 1.
DO $repair$
DECLARE
  definition text;
  old text;
BEGIN
  definition := pg_catalog.pg_get_functiondef('public.commerce_cart_build_checkout_snapshot(uuid,uuid)'::regprocedure);
  IF position('''isSantaOffer''' IN definition) > 0 THEN RETURN; END IF;

  old := $old$      l.has_assurance AS has_assurance,$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin checkout line_checks source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$      l.is_santa_offer AS is_santa_offer,
      l.has_assurance AS has_assurance,$new$
  );

  old := $old$) AND public.commerce_cart_condition_supported(p_merchant_id,l.product_id,l.variant_id,l.condition) AS offer_ok,$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin checkout offer_ok source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$) AND public.commerce_cart_condition_supported(p_merchant_id,l.product_id,l.variant_id,l.condition) AND (NOT l.is_santa_offer OR l.quantity = 1) AS offer_ok,$new$
  );

  old := $old$      voucher_award_id,
      has_assurance,
      assurance_rate,$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin checkout enriched source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$      voucher_award_id,
      is_santa_offer,
      has_assurance,
      assurance_rate,$new$
  );

  old := $old$        'hasAssurance', has_assurance,$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin checkout json source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$        'isSantaOffer', is_santa_offer,
        'hasAssurance', has_assurance,$new$
  );

  EXECUTE definition;
END $repair$;

-- 4. Order binding: reject any Santa line whose quantity <> 1.
DO $repair$
DECLARE
  definition text;
  old text;
BEGIN
  definition := pg_catalog.pg_get_functiondef('public.create_storefront_order_with_cart_binding(text,uuid,integer,jsonb)'::regprocedure);
  IF position('NOT l.is_santa_offer OR l.quantity = 1' IN definition) > 0 THEN RETURN; END IF;

  old := $old$            AND item -> 'quantity' = to_jsonb(l.quantity)$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin order binding quantity source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    old || E'\n            AND (NOT l.is_santa_offer OR l.quantity = 1)'
  );
  EXECUTE definition;
END $repair$;

-- 5. Mutate writer: isolate Santa lane, pin quantity to 1 on add/replace, reject set_quantity <> 1 and duplicate Santa adds.
DO $repair$
DECLARE
  definition text;
  old text;
BEGIN
  definition := pg_catalog.pg_get_functiondef('public.commerce_cart_mutate_authorized_impl(uuid,text,integer,jsonb)'::regprocedure);
  IF position('v_is_santa_offer' IN definition) > 0 THEN RETURN; END IF;

  old := $old$  v_neg_status text;$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin mutate decl source mismatch';
  END IF;
  definition := replace(definition, old, old || E'\n  v_is_santa_offer boolean;');

  old := $old$    v_neg_status:=public.commerce_cart_negotiation_status(v_merchant,v_product_id,v_variant_id,v_condition,v_negotiated,v_neg_status);$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin mutate add neg source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    old || E'\n    v_is_santa_offer := coalesce((p_command ->> ''isSantaOffer'')::boolean, false);'
  );

  old := $old$      AND negotiation_status IS NOT DISTINCT FROM v_neg_status;$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin mutate add lookup source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$      AND negotiation_status IS NOT DISTINCT FROM v_neg_status
      AND is_santa_offer IS NOT DISTINCT FROM v_is_santa_offer;$new$
  );

  old := $old$      IF v_line.voucher_token IS NOT NULL AND v_line.voucher_award_id IS NOT NULL THEN$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin mutate add merge guard source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$      IF (v_line.voucher_token IS NOT NULL AND v_line.voucher_award_id IS NOT NULL) OR v_line.is_santa_offer THEN$new$
  );

  old := $old$      INSERT INTO public.commerce_cart_lines (
        merchant_id, cart_id, product_id, variant_id, condition, options, quantity,
        negotiated_unit_price_minor, negotiation_status, voucher_token, voucher_award_id,
        last_unit_price_minor, has_assurance, assurance_rate
      ) VALUES (
        v_merchant, p_cart_id, v_product_id, v_variant_id, v_condition, v_options,
        CASE WHEN v_voucher_token IS NOT NULL AND v_voucher_award IS NOT NULL THEN 1 ELSE v_quantity END,
        v_negotiated, public.commerce_cart_negotiation_status(v_merchant, v_product_id, v_variant_id, v_condition, v_negotiated, v_neg_status),
        v_voucher_token, v_voucher_award::uuid,
        public.commerce_cart_offer_price_minor(v_merchant, v_product_id, v_variant_id, v_condition), coalesce((p_command->>'hasAssurance')::boolean,false), CASE WHEN coalesce((p_command->>'hasAssurance')::boolean,false) THEN 0.05 ELSE NULL END
      );$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin mutate add insert source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$      INSERT INTO public.commerce_cart_lines (
        merchant_id, cart_id, product_id, variant_id, condition, options, quantity,
        negotiated_unit_price_minor, negotiation_status, voucher_token, voucher_award_id,
        last_unit_price_minor, has_assurance, assurance_rate, is_santa_offer
      ) VALUES (
        v_merchant, p_cart_id, v_product_id, v_variant_id, v_condition, v_options,
        CASE WHEN (v_voucher_token IS NOT NULL AND v_voucher_award IS NOT NULL) OR v_is_santa_offer THEN 1 ELSE v_quantity END,
        v_negotiated, public.commerce_cart_negotiation_status(v_merchant, v_product_id, v_variant_id, v_condition, v_negotiated, v_neg_status),
        v_voucher_token, v_voucher_award::uuid,
        public.commerce_cart_offer_price_minor(v_merchant, v_product_id, v_variant_id, v_condition), coalesce((p_command->>'hasAssurance')::boolean,false), CASE WHEN coalesce((p_command->>'hasAssurance')::boolean,false) THEN 0.05 ELSE NULL END, v_is_santa_offer
      );$new$
  );

  old := $old$    IF (v_line.voucher_token IS NOT NULL AND v_line.voucher_award_id IS NOT NULL)
      AND v_quantity <> 1 THEN$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin mutate set_quantity guard source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$    IF ((v_line.voucher_token IS NOT NULL AND v_line.voucher_award_id IS NOT NULL) OR v_line.is_santa_offer)
      AND v_quantity <> 1 THEN$new$
  );

  old := $old$      negotiated bigint, neg_status text, assurance boolean$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin mutate replace temp table source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$      negotiated bigint, neg_status text, assurance boolean, is_santa_offer boolean$new$
  );

  old := $old$      v_neg_status := public.commerce_cart_negotiation_status(v_merchant,v_product_id,v_variant_id,v_condition,v_negotiated,v_neg_status);$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin mutate replace neg source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    old || E'\n      v_is_santa_offer := coalesce((v_entry ->> ''isSantaOffer'')::boolean, false);'
  );

  old := $old$AND w.neg_status IS NOT DISTINCT FROM v_neg_status$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 2 THEN
    RAISE EXCEPTION 'santa pin mutate replace want identity source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    old || E'\n          AND w.is_santa_offer IS NOT DISTINCT FROM v_is_santa_offer'
  );

  old := $old$        IF v_voucher_token IS NOT NULL AND v_voucher_award IS NOT NULL THEN$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin mutate replace dup guard source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$        IF (v_voucher_token IS NOT NULL AND v_voucher_award IS NOT NULL) OR v_is_santa_offer THEN$new$
  );

  old := $old$        INSERT INTO cart_replace_want VALUES (
          v_product_id, v_variant_id, v_condition, v_options,
          CASE WHEN v_voucher_token IS NOT NULL AND v_voucher_award IS NOT NULL THEN 1 ELSE v_quantity END,
          v_voucher_token, v_voucher_award::uuid, v_negotiated,
          public.commerce_cart_negotiation_status(v_merchant, v_product_id, v_variant_id, v_condition, v_negotiated, v_neg_status), coalesce((v_entry->>'hasAssurance')::boolean,false)
        );$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin mutate replace want insert source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$        INSERT INTO cart_replace_want VALUES (
          v_product_id, v_variant_id, v_condition, v_options,
          CASE WHEN (v_voucher_token IS NOT NULL AND v_voucher_award IS NOT NULL) OR v_is_santa_offer THEN 1 ELSE v_quantity END,
          v_voucher_token, v_voucher_award::uuid, v_negotiated,
          public.commerce_cart_negotiation_status(v_merchant, v_product_id, v_variant_id, v_condition, v_negotiated, v_neg_status), coalesce((v_entry->>'hasAssurance')::boolean,false), v_is_santa_offer
        );$new$
  );

  old := $old$AND w.neg_status IS NOT DISTINCT FROM l.negotiation_status$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 3 THEN
    RAISE EXCEPTION 'santa pin mutate replace line identity source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    old || E'\n        AND w.is_santa_offer IS NOT DISTINCT FROM l.is_santa_offer'
  );

  old := $old$    -- Delete lines with no matching wanted identity; update matched ones.$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin mutate replace downgrade guard source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$    IF EXISTS (
      SELECT 1 FROM public.commerce_cart_lines l
      JOIN cart_replace_want w
        ON w.product_id = l.product_id
        AND w.variant_id IS NOT DISTINCT FROM l.variant_id
        AND w.condition IS NOT DISTINCT FROM l.condition
        AND w.options = l.options
        AND w.voucher_token IS NOT DISTINCT FROM l.voucher_token
        AND w.voucher_award IS NOT DISTINCT FROM l.voucher_award_id
        AND w.negotiated IS NOT DISTINCT FROM l.negotiated_unit_price_minor
        AND w.neg_status IS NOT DISTINCT FROM l.negotiation_status
      WHERE l.merchant_id = v_merchant AND l.cart_id = p_cart_id
        AND l.is_santa_offer
        AND NOT w.is_santa_offer
        AND NOT EXISTS (
          SELECT 1 FROM cart_replace_want keep
          WHERE keep.product_id = l.product_id
            AND keep.variant_id IS NOT DISTINCT FROM l.variant_id
            AND keep.condition IS NOT DISTINCT FROM l.condition
            AND keep.options = l.options
            AND keep.voucher_token IS NOT DISTINCT FROM l.voucher_token
            AND keep.voucher_award IS NOT DISTINCT FROM l.voucher_award_id
            AND keep.negotiated IS NOT DISTINCT FROM l.negotiated_unit_price_minor
            AND keep.neg_status IS NOT DISTINCT FROM l.negotiation_status
            AND keep.is_santa_offer
        )
    ) THEN
      RAISE EXCEPTION 'invalid_line' USING ERRCODE = 'P0001';
    END IF;
    -- Delete lines with no matching wanted identity; update matched ones.$new$
  );

  old := $old$    INSERT INTO public.commerce_cart_lines (
      merchant_id, cart_id, product_id, variant_id, condition, options, quantity,
      negotiated_unit_price_minor, negotiation_status, voucher_token, voucher_award_id,
      last_unit_price_minor, has_assurance, assurance_rate
    )
    SELECT v_merchant, p_cart_id, w.product_id, w.variant_id, w.condition, w.options,
      w.quantity, w.negotiated, w.neg_status, w.voucher_token, w.voucher_award,
      public.commerce_cart_offer_price_minor(v_merchant, w.product_id, w.variant_id, w.condition), w.assurance, CASE WHEN w.assurance THEN 0.05 ELSE NULL END$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin mutate replace insert source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$    INSERT INTO public.commerce_cart_lines (
      merchant_id, cart_id, product_id, variant_id, condition, options, quantity,
      negotiated_unit_price_minor, negotiation_status, voucher_token, voucher_award_id,
      last_unit_price_minor, has_assurance, assurance_rate, is_santa_offer
    )
    SELECT v_merchant, p_cart_id, w.product_id, w.variant_id, w.condition, w.options,
      w.quantity, w.negotiated, w.neg_status, w.voucher_token, w.voucher_award,
      public.commerce_cart_offer_price_minor(v_merchant, w.product_id, w.variant_id, w.condition), w.assurance, CASE WHEN w.assurance THEN 0.05 ELSE NULL END, w.is_santa_offer$new$
  );

  EXECUTE definition;
END $repair$;

-- 6. Cart create writer: isolate Santa lane and pin quantity = 1.
DO $repair$
DECLARE
  definition text;
  old text;
BEGIN
  definition := pg_catalog.pg_get_functiondef('public.commerce_cart_create_device_impl(text,jsonb,text)'::regprocedure);
  IF position('v_is_santa_offer' IN definition) > 0 THEN RETURN; END IF;

  old := $old$  v_staged public.commerce_cart_lines%ROWTYPE;$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin create decl source mismatch';
  END IF;
  definition := replace(definition, old, old || E'\n  v_is_santa_offer boolean;');

  old := $old$    PERFORM public.commerce_cart_require_offer(v_merchant, v_product_id, v_variant_id, v_condition);$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin create require_offer source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    old || E'\n    v_is_santa_offer := coalesce((v_line ->> ''isSantaOffer'')::boolean, false);'
  );

  old := $old$      AND voucher_award_id IS NOT DISTINCT FROM
        (CASE WHEN v_voucher_award IS NULL THEN NULL ELSE v_voucher_award::uuid END);$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin create lookup source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    old || E'\n      AND is_santa_offer IS NOT DISTINCT FROM v_is_santa_offer'
  );
  -- Restore semicolon right after our inserted line cleanly.
  definition := replace(
    definition,
    $fix$        (CASE WHEN v_voucher_award IS NULL THEN NULL ELSE v_voucher_award::uuid END);
      AND is_santa_offer IS NOT DISTINCT FROM v_is_santa_offer$fix$,
    $fixed$        (CASE WHEN v_voucher_award IS NULL THEN NULL ELSE v_voucher_award::uuid END)
      AND is_santa_offer IS NOT DISTINCT FROM v_is_santa_offer;$fixed$
  );

  old := $old$      IF (v_staged.voucher_token IS NOT NULL AND v_staged.voucher_award_id IS NOT NULL)$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin create merge guard source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$      IF ((v_staged.voucher_token IS NOT NULL AND v_staged.voucher_award_id IS NOT NULL) OR v_staged.is_santa_offer)$new$
  );

  old := $old$      INSERT INTO public.commerce_cart_lines (
        merchant_id, cart_id, product_id, variant_id, condition, options, quantity,
        negotiated_unit_price_minor, negotiation_status, voucher_token, voucher_award_id,
        last_unit_price_minor, has_assurance, assurance_rate
      ) VALUES (
        v_merchant, v_cart_id, v_product_id, v_variant_id, v_condition, v_options,
        CASE WHEN v_voucher_token IS NOT NULL AND v_voucher_award IS NOT NULL THEN 1 ELSE v_quantity END,
        v_negotiated, public.commerce_cart_negotiation_status(v_merchant, v_product_id, v_variant_id, v_condition, v_negotiated, v_neg_status),
        v_voucher_token, CASE WHEN v_voucher_award IS NULL THEN NULL ELSE v_voucher_award::uuid END,
        public.commerce_cart_offer_price_minor(v_merchant, v_product_id, v_variant_id, v_condition), coalesce((v_line->>'hasAssurance')::boolean,false), CASE WHEN coalesce((v_line->>'hasAssurance')::boolean,false) THEN 0.05 ELSE NULL END
      );$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin create insert source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$      INSERT INTO public.commerce_cart_lines (
        merchant_id, cart_id, product_id, variant_id, condition, options, quantity,
        negotiated_unit_price_minor, negotiation_status, voucher_token, voucher_award_id,
        last_unit_price_minor, has_assurance, assurance_rate, is_santa_offer
      ) VALUES (
        v_merchant, v_cart_id, v_product_id, v_variant_id, v_condition, v_options,
        CASE WHEN (v_voucher_token IS NOT NULL AND v_voucher_award IS NOT NULL) OR v_is_santa_offer THEN 1 ELSE v_quantity END,
        v_negotiated, public.commerce_cart_negotiation_status(v_merchant, v_product_id, v_variant_id, v_condition, v_negotiated, v_neg_status),
        v_voucher_token, CASE WHEN v_voucher_award IS NULL THEN NULL ELSE v_voucher_award::uuid END,
        public.commerce_cart_offer_price_minor(v_merchant, v_product_id, v_variant_id, v_condition), coalesce((v_line->>'hasAssurance')::boolean,false), CASE WHEN coalesce((v_line->>'hasAssurance')::boolean,false) THEN 0.05 ELSE NULL END, v_is_santa_offer
      );$new$
  );

  EXECUTE definition;
END $repair$;

-- 7. Legacy migration writer: isolate Santa lane and pin quantity = 1.
DO $repair$
DECLARE
  definition text;
  old text;
BEGIN
  definition := pg_catalog.pg_get_functiondef('public.commerce_cart_migrate_legacy_owner_impl(text,text,text,jsonb,text,text)'::regprocedure);
  IF position('v_is_santa_offer' IN definition) > 0 THEN RETURN; END IF;

  old := $old$  v_legacy_updated timestamptz;$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin legacy decl source mismatch';
  END IF;
  definition := replace(definition, old, old || E'\n  v_is_santa_offer boolean;');

  old := $old$    negotiated bigint, neg_status text, assurance boolean$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin legacy temp table source mismatch';
  END IF;
  definition := replace(definition, old, old || ', is_santa_offer boolean');

  old := $old$    PERFORM public.commerce_cart_require_offer(v_merchant, v_product_id, v_variant_id, v_condition);$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin legacy require_offer source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    old || E'\n    v_is_santa_offer := coalesce((v_line ->> ''isSantaOffer'')::boolean, false);'
  );

  old := $old$      AND w.voucher_award IS NOT DISTINCT FROM v_voucher_award::uuid;$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin legacy lookup source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$      AND w.voucher_award IS NOT DISTINCT FROM v_voucher_award::uuid
      AND w.is_santa_offer IS NOT DISTINCT FROM v_is_santa_offer;$new$
  );

  old := $old$    IF NOT FOUND THEN
      INSERT INTO cart_migrate_want VALUES (
        v_product_id, v_variant_id, v_condition, v_options, v_quantity,
        v_voucher_token, v_voucher_award::uuid, v_negotiated,
        public.commerce_cart_negotiation_status(v_merchant, v_product_id, v_variant_id, v_condition, v_negotiated, v_neg_status), coalesce((v_line->>'hasAssurance')::boolean,false)
      );
    END IF;$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin legacy want insert source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$    IF FOUND THEN
      IF v_is_santa_offer THEN RAISE EXCEPTION 'invalid_line' USING ERRCODE = 'P0001'; END IF;
    ELSE
      INSERT INTO cart_migrate_want VALUES (
        v_product_id, v_variant_id, v_condition, v_options,
        CASE WHEN v_is_santa_offer THEN 1 ELSE v_quantity END,
        v_voucher_token, v_voucher_award::uuid, v_negotiated,
        public.commerce_cart_negotiation_status(v_merchant, v_product_id, v_variant_id, v_condition, v_negotiated, v_neg_status), coalesce((v_line->>'hasAssurance')::boolean,false), v_is_santa_offer
      );
    END IF;$new$
  );

  old := $old$  INSERT INTO public.commerce_cart_lines (
    merchant_id, cart_id, product_id, variant_id, condition, options, quantity,
    negotiated_unit_price_minor, negotiation_status, voucher_token, voucher_award_id,
    last_unit_price_minor, has_assurance, assurance_rate
  )
  SELECT v_merchant, v_cart_id, w.product_id, w.variant_id, w.condition, w.options,
    CASE WHEN w.voucher_token IS NOT NULL AND w.voucher_award IS NOT NULL THEN 1 ELSE w.quantity END,
    w.negotiated, w.neg_status, w.voucher_token, w.voucher_award,
    public.commerce_cart_offer_price_minor(v_merchant, w.product_id, w.variant_id, w.condition), w.assurance, CASE WHEN w.assurance THEN 0.05 ELSE NULL END
  FROM cart_migrate_want w;$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin legacy insert source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$  INSERT INTO public.commerce_cart_lines (
    merchant_id, cart_id, product_id, variant_id, condition, options, quantity,
    negotiated_unit_price_minor, negotiation_status, voucher_token, voucher_award_id,
    last_unit_price_minor, has_assurance, assurance_rate, is_santa_offer
  )
  SELECT v_merchant, v_cart_id, w.product_id, w.variant_id, w.condition, w.options,
    CASE WHEN (w.voucher_token IS NOT NULL AND w.voucher_award IS NOT NULL) OR coalesce(w.is_santa_offer, false) THEN 1 ELSE w.quantity END,
    w.negotiated, w.neg_status, w.voucher_token, w.voucher_award,
    public.commerce_cart_offer_price_minor(v_merchant, w.product_id, w.variant_id, w.condition), w.assurance, CASE WHEN w.assurance THEN 0.05 ELSE NULL END, coalesce(w.is_santa_offer, false)
  FROM cart_migrate_want w;$new$
  );

  EXECUTE definition;
END $repair$;

-- 8. Handoff coverage executor & wrapper: preserve is_santa_offer lane & pin quantity = 1.
DO $repair$
DECLARE
  definition text;
  old text;
BEGIN
  definition := pg_catalog.pg_get_functiondef('public.commerce_cart_redeem_handoff_coverage_impl(text,uuid,text,text,text,uuid,integer,integer,jsonb,jsonb)'::regprocedure);
  IF position('v_is_santa_offer' IN definition) > 0 THEN RETURN; END IF;

  old := $old$  v_assurance_rate numeric;$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin handoff decl source mismatch';
  END IF;
  definition := replace(definition, old, old || E'\n  v_is_santa_offer boolean;');

  old := $old$    v_assurance := false;$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin handoff loop init source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    old || E'\n    v_is_santa_offer := coalesce((v_line ->> ''isSantaOffer'')::boolean, false);'
  );

  old := $old$      SELECT l.voucher_token,l.voucher_award_id::text,l.negotiated_unit_price_minor,l.negotiation_status,l.quantity
      INTO v_voucher_token,v_voucher_award,v_negotiated,v_neg_status,v_selected_quantity$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin handoff sourceLineId source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$      SELECT l.voucher_token,l.voucher_award_id::text,l.negotiated_unit_price_minor,l.negotiation_status,l.quantity,l.is_santa_offer
      INTO v_voucher_token,v_voucher_award,v_negotiated,v_neg_status,v_selected_quantity,v_is_santa_offer$new$
  );

  old := $old$          AND (s.value ->> 'negStatus') IS NOT DISTINCT FROM v_neg_status))$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin handoff staged dup source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$          AND (s.value ->> 'negStatus') IS NOT DISTINCT FROM v_neg_status
          AND coalesce((s.value ->> 'isSantaOffer')::boolean, false) IS NOT DISTINCT FROM v_is_santa_offer))$new$
  );

  old := $old$        AND l.negotiation_status IS NOT DISTINCT FROM v_neg_status))$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 2 THEN
    RAISE EXCEPTION 'santa pin handoff stored lookup source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$        AND l.negotiation_status IS NOT DISTINCT FROM v_neg_status
        AND l.is_santa_offer IS NOT DISTINCT FROM v_is_santa_offer))$new$
  );

  old := $old$OR v_dest_line.negotiation_status IS DISTINCT FROM v_incoming_line.negotiation_status$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 4 THEN
    RAISE EXCEPTION 'santa pin handoff conflict check source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    old || ' OR v_dest_line.is_santa_offer IS DISTINCT FROM v_incoming_line.is_santa_offer'
  );

  old := $old$      v_assurance := v_dest_line.has_assurance OR coalesce(v_incoming_line.has_assurance,false);
      v_assurance_rate := coalesce(v_dest_line.assurance_rate,v_incoming_line.assurance_rate);$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin handoff dest branch source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    old || E'\n      v_is_santa_offer := v_dest_line.is_santa_offer;'
  );

  old := $old$        v_assurance := v_incoming_line.has_assurance;
        v_assurance_rate := v_incoming_line.assurance_rate;$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin handoff conflict incoming branch source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    old || E'\n        v_is_santa_offer := v_incoming_line.is_santa_offer;'
  );

  old := $old$        v_assurance := v_dest_line.has_assurance;
        v_assurance_rate := v_dest_line.assurance_rate;$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 2 THEN
    RAISE EXCEPTION 'santa pin handoff conflict dest branch source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    old || E'\n        v_is_santa_offer := v_dest_line.is_santa_offer;'
  );

  old := $old$      v_assurance := v_incoming_line.has_assurance;
      v_assurance_rate := v_incoming_line.assurance_rate;$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin handoff incoming branch source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    old || E'\n      v_is_santa_offer := v_incoming_line.is_santa_offer;'
  );

  old := $old$    IF v_voucher_token IS NOT NULL AND v_voucher_award IS NOT NULL THEN$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin handoff expected qty guard source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$    IF (v_voucher_token IS NOT NULL AND v_voucher_award IS NOT NULL) OR v_is_santa_offer THEN$new$
  );

  old := $old$      'negStatus', v_neg_status, 'assurance', v_assurance,$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin handoff staged build source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$      'negStatus', v_neg_status, 'isSantaOffer', v_is_santa_offer, 'assurance', v_assurance,$new$
  );

  old := $old$    INSERT INTO public.commerce_cart_lines (
      merchant_id, cart_id, product_id, variant_id, condition, options, quantity,
      negotiated_unit_price_minor, negotiation_status, voucher_token, voucher_award_id,
      has_assurance, assurance_rate, last_unit_price_minor
    ) VALUES (
      v_merchant, v_incoming.id,
      (v_line ->> 'product')::uuid,
      CASE WHEN v_line ->> 'variant' IS NULL THEN NULL ELSE (v_line ->> 'variant')::uuid END,
      v_line ->> 'condition', v_line -> 'options',
      CASE WHEN (v_line ->> 'voucherToken') IS NOT NULL AND (v_line ->> 'voucherAward') IS NOT NULL
        THEN 1 ELSE (v_line ->> 'quantity')::integer END,$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin handoff insert head source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$    INSERT INTO public.commerce_cart_lines (
      merchant_id, cart_id, product_id, variant_id, condition, options, quantity,
      negotiated_unit_price_minor, negotiation_status, voucher_token, voucher_award_id,
      has_assurance, assurance_rate, is_santa_offer, last_unit_price_minor
    ) VALUES (
      v_merchant, v_incoming.id,
      (v_line ->> 'product')::uuid,
      CASE WHEN v_line ->> 'variant' IS NULL THEN NULL ELSE (v_line ->> 'variant')::uuid END,
      v_line ->> 'condition', v_line -> 'options',
      CASE WHEN ((v_line ->> 'voucherToken') IS NOT NULL AND (v_line ->> 'voucherAward') IS NOT NULL)
        OR coalesce((v_line ->> 'isSantaOffer')::boolean, false)
        THEN 1 ELSE (v_line ->> 'quantity')::integer END,$new$
  );

  old := $old$      CASE WHEN v_line ->> 'assuranceRate' IS NULL THEN NULL ELSE (v_line ->> 'assuranceRate')::numeric END,
      public.commerce_cart_offer_price_minor($old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin handoff insert tail source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$      CASE WHEN v_line ->> 'assuranceRate' IS NULL THEN NULL ELSE (v_line ->> 'assuranceRate')::numeric END,
      coalesce((v_line ->> 'isSantaOffer')::boolean, false),
      public.commerce_cart_offer_price_minor($new$
  );

  EXECUTE definition;
END $repair$;

DO $repair$
DECLARE
  definition text;
  old text;
BEGIN
  definition := pg_catalog.pg_get_functiondef('public.commerce_cart_redeem_handoff(text,uuid,text,text,text,uuid,integer,integer,jsonb,jsonb)'::regprocedure);
  IF position('is_santa_offer' IN definition) > 0 THEN RETURN; END IF;

  old := $old$AND parsed.pi_neg_status IS NOT DISTINCT FROM l.negotiation_status)$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin handoff wrapper parsed lane source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$AND parsed.pi_neg_status IS NOT DISTINCT FROM l.negotiation_status
          AND coalesce((line ->> 'isSantaOffer')::boolean, false) IS NOT DISTINCT FROM l.is_santa_offer)$new$
  );

  old := $old$AND selected.negotiation_status IS NOT DISTINCT FROM l.negotiation_status))))$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin handoff wrapper selected lane source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$AND selected.negotiation_status IS NOT DISTINCT FROM l.negotiation_status
            AND selected.is_santa_offer IS NOT DISTINCT FROM l.is_santa_offer))))$new$
  );

  EXECUTE definition;
END $repair$;

-- 9. MCP incremental import: treat is_santa_offer lines as private offer lanes.
DO $repair$
DECLARE
  definition text;
  old text;
BEGIN
  definition := pg_catalog.pg_get_functiondef('public.commerce_cart_import_mcp_handoff(text,uuid,text,integer)'::regprocedure);
  IF position('is_santa_offer' IN definition) > 0 THEN RETURN; END IF;

  old := $old$WHERE destination_line.voucher_token IS NULL AND destination_line.voucher_award_id IS NULL
      AND (destination_line.has_assurance OR destination_line.negotiated_unit_price_minor IS NOT NULL$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin mcp dest source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$WHERE destination_line.voucher_token IS NULL AND destination_line.voucher_award_id IS NULL
      AND (destination_line.has_assurance OR destination_line.is_santa_offer OR destination_line.negotiated_unit_price_minor IS NOT NULL$new$
  );

  old := $old$AND (l.voucher_token IS NOT NULL OR l.voucher_award_id IS NOT NULL
        OR l.negotiated_unit_price_minor IS NOT NULL OR coalesce(l.negotiation_status, 'none') <> 'none'
        OR l.has_assurance)$old$;
  IF (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'santa pin mcp src source mismatch';
  END IF;
  definition := replace(
    definition,
    old,
    $new$AND (l.voucher_token IS NOT NULL OR l.voucher_award_id IS NOT NULL
        OR l.is_santa_offer
        OR l.negotiated_unit_price_minor IS NOT NULL OR coalesce(l.negotiation_status, 'none') <> 'none'
        OR l.has_assurance)$new$
  );

  EXECUTE definition;
END $repair$;
