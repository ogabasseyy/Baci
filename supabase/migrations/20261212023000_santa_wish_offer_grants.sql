-- A Santa quote is a bearer grant to add one verified product at its quoted
-- price for 24 hours. After admission, normal cart and checkout rules apply.
-- No client-visible clock or caller-supplied tenant determines eligibility.
CREATE TABLE IF NOT EXISTS private.santa_wish_offers (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  catalog_minor bigint NOT NULL CHECK (catalog_minor > 0),
  granted_minor bigint NOT NULL CHECK (granted_minor BETWEEN 0 AND catalog_minor),
  issued_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', clock_timestamp())
);
CREATE INDEX IF NOT EXISTS santa_wish_offers_merchant_idx ON private.santa_wish_offers(merchant_id, issued_at);
CREATE INDEX IF NOT EXISTS santa_wish_offers_product_idx ON private.santa_wish_offers(product_id);
ALTER TABLE private.santa_wish_offers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS santa_wish_offers_no_direct_access ON private.santa_wish_offers;
CREATE POLICY santa_wish_offers_no_direct_access ON private.santa_wish_offers
  AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
REVOKE ALL ON private.santa_wish_offers FROM PUBLIC, anon, authenticated, service_role, commerce_cart_shopper;

-- Same signed agentic checkout claims as the Santa analytics client. An
-- ordinary shopper JWT, including user-editable metadata, confers no access.
CREATE OR REPLACE FUNCTION private.santa_wish_merchant()
RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT m.id FROM public.merchants m CROSS JOIN (SELECT auth.jwt() AS claims) c
  WHERE c.claims->>'role' = 'authenticated'
    AND c.claims->>'agentic_context' = 'checkout'
    AND c.claims->>'sub' = c.claims->>'agentic_merchant_id'
    AND m.id = public.current_agentic_merchant_id()
    AND m.slug = c.claims->>'agentic_merchant_slug'
    AND m.is_published
    AND CASE WHEN jsonb_typeof(c.claims->'exp') = 'number' THEN
      (c.claims->>'exp')::numeric > extract(epoch FROM statement_timestamp())
    ELSE false END;
$$;
REVOKE ALL ON FUNCTION private.santa_wish_merchant() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.santa_wish_terms_match(
  p_merchant uuid, p_product uuid, p_currency text, p_catalog bigint, p_granted bigint
) RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.products p JOIN public.merchants m ON m.id = p.merchant_id
    WHERE p.id = p_product AND m.id = p_merchant AND m.is_published
      AND public.commerce_cart_resolve_merchant_currency(m.payout_currency, m.country) = p_currency
      AND p.status = 'active' AND p.price * 100 = p_catalog AND p_catalog > 0
      AND NOT coalesce(p.has_variants, false) AND NOT coalesce(p.has_condition_offers, false)
      AND p.variant_model IS DISTINCT FROM 'sku_matrix'
      AND coalesce((to_jsonb(p)->>'minimum_order_quantity')::integer, 1) <= 1
      AND coalesce(cardinality(p.available_conditions), 0) <= 1
      AND (p.manage_stock IS FALSE OR greatest(p.stock_quantity, p.stock, 0) > 0)
      AND (p_catalog = p_granted OR public.commerce_cart_negotiation_status(
        p_merchant, p_product, NULL, NULL, p_granted, 'accepted'
      ) = 'accepted')
  );
$$;
REVOKE ALL ON FUNCTION private.santa_wish_terms_match(uuid,uuid,text,bigint,bigint)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.issue_santa_wish_offers(p_offers jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  merchant uuid := private.santa_wish_merchant();
  offer jsonb;
  grant_row private.santa_wish_offers%ROWTYPE;
  result jsonb := '[]';
BEGIN
  IF merchant IS NULL THEN RAISE insufficient_privilege; END IF;
  IF jsonb_typeof(p_offers) IS DISTINCT FROM 'array' OR jsonb_array_length(p_offers) NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'invalid_offers';
  END IF;
  FOR offer IN SELECT value FROM jsonb_array_elements(p_offers) LOOP
    IF NOT private.santa_wish_terms_match(
      merchant, (offer->>'productId')::uuid, offer->>'currency',
      (offer->>'catalogUnitPriceMinor')::bigint, (offer->>'grantedUnitPriceMinor')::bigint
    ) THEN RAISE EXCEPTION 'invalid_offer'; END IF;
    INSERT INTO private.santa_wish_offers(merchant_id, product_id, currency, catalog_minor, granted_minor)
    VALUES (merchant, (offer->>'productId')::uuid, offer->>'currency',
      (offer->>'catalogUnitPriceMinor')::bigint, (offer->>'grantedUnitPriceMinor')::bigint)
    RETURNING * INTO grant_row;
    result := result || jsonb_build_array(jsonb_build_object(
      'productId', grant_row.product_id, 'santaOfferId', grant_row.id,
      'expiresAt', to_char((grant_row.issued_at + interval '24 hours') AT TIME ZONE 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ));
  END LOOP;
  -- Bounded, merchant-scoped housekeeping. Validity never depends on deletion.
  DELETE FROM private.santa_wish_offers WHERE id IN (
    SELECT id FROM private.santa_wish_offers WHERE merchant_id = merchant
      AND issued_at <= statement_timestamp() - interval '24 hours'
    ORDER BY issued_at LIMIT 12 FOR UPDATE SKIP LOCKED
  );
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.issue_santa_wish_offers(jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.issue_santa_wish_offers(jsonb) TO authenticated;

-- Re-read live terms for both the ID-based product lookup (legacy local cart)
-- and the canonical writer. Only the latter can persist a shared offer.
CREATE OR REPLACE FUNCTION private.santa_wish_is_live(
  p_merchant uuid, p_offer_id uuid, p_product_id uuid, p_currency text,
  p_catalog_unit_price_minor bigint, p_granted_unit_price_minor bigint
) RETURNS boolean LANGUAGE sql VOLATILE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM private.santa_wish_offers g
    WHERE g.id = p_offer_id AND g.merchant_id = p_merchant AND g.product_id = p_product_id
      AND g.currency = p_currency AND g.catalog_minor = p_catalog_unit_price_minor
      AND g.granted_minor = p_granted_unit_price_minor
      AND g.issued_at <= clock_timestamp()
      AND g.issued_at + interval '24 hours' > clock_timestamp()
      AND private.santa_wish_terms_match(g.merchant_id, g.product_id, g.currency, g.catalog_minor, g.granted_minor)
  );
$$;
REVOKE ALL ON FUNCTION private.santa_wish_is_live(uuid,uuid,uuid,text,bigint,bigint)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.validate_santa_wish_offer(
  p_offer_id uuid, p_product_id uuid, p_currency text,
  p_catalog_unit_price_minor bigint, p_granted_unit_price_minor bigint
) RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.santa_wish_is_live(private.santa_wish_merchant(), p_offer_id, p_product_id,
    p_currency, p_catalog_unit_price_minor, p_granted_unit_price_minor);
$$;
REVOKE ALL ON FUNCTION public.validate_santa_wish_offer(uuid,uuid,text,bigint,bigint)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.validate_santa_wish_offer(uuid,uuid,text,bigint,bigint) TO authenticated;

CREATE OR REPLACE FUNCTION private.require_santa_wish_offer(
  p_merchant uuid, p_currency text, p_line jsonb, p_existing_cart uuid DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  item record;
  catalog bigint;
  status text;
BEGIN
  IF NOT coalesce((p_line->>'isSantaOffer')::boolean, false) THEN
    IF p_line ? 'santaOfferId' THEN RAISE EXCEPTION 'invalid_line'; END IF;
    RETURN;
  END IF;
  SELECT * INTO item FROM public.commerce_cart_parse_input_line(p_line);
  IF item.pi_product IS NULL OR item.pi_quantity IS DISTINCT FROM 1
     OR item.pi_condition IS NOT NULL OR item.pi_variant IS NOT NULL OR item.pi_options <> '{}'::jsonb
     OR item.pi_voucher_token IS NOT NULL OR item.pi_voucher_award IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_line';
  END IF;
  status := public.commerce_cart_negotiation_status(
    p_merchant, item.pi_product, NULL, NULL, item.pi_negotiated, item.pi_neg_status
  );
  -- replace also serializes previously admitted lines. Match the complete
  -- locked lane so an old quote cannot be used to introduce a different one.
  IF p_existing_cart IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.commerce_cart_lines l
    WHERE l.cart_id = p_existing_cart AND l.merchant_id = p_merchant AND l.is_santa_offer
      AND l.product_id = item.pi_product AND l.quantity = 1
      AND l.variant_id IS NULL AND l.condition IS NULL AND l.options = '{}'::jsonb
      AND l.voucher_token IS NULL AND l.voucher_award_id IS NULL
      AND l.negotiated_unit_price_minor IS NOT DISTINCT FROM item.pi_negotiated
      AND l.negotiation_status IS NOT DISTINCT FROM status
  ) THEN RETURN; END IF;
  catalog := public.commerce_cart_offer_price_minor(p_merchant, item.pi_product, NULL, NULL);
  IF (item.pi_negotiated IS NOT NULL AND status IS DISTINCT FROM 'accepted')
     OR NOT private.santa_wish_is_live(
       p_merchant, (p_line->>'santaOfferId')::uuid, item.pi_product, p_currency,
       catalog, coalesce(item.pi_negotiated, catalog)
     ) THEN RAISE EXCEPTION 'invalid_line'; END IF;
EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'invalid_line';
END;
$$;
REVOKE ALL ON FUNCTION private.require_santa_wish_offer(uuid,text,jsonb,uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Insert admission checks after the writers' authenticated replay and version
-- fences. Handoffs already derive all attachments from locked stored lines.
DO $repair$
DECLARE
  patch record;
  definition text;
BEGIN
  FOR patch IN SELECT * FROM (VALUES
    ('public.commerce_cart_mutate_authorized_impl(uuid,text,integer,jsonb)',
     $old$v_is_santa_offer := coalesce((p_command ->> 'isSantaOffer')::boolean, false);$old$,
     $new$PERFORM private.require_santa_wish_offer(v_merchant, v_cart.currency, p_command);$new$),
    ('public.commerce_cart_mutate_authorized_impl(uuid,text,integer,jsonb)',
     $old$v_is_santa_offer := coalesce((v_entry ->> 'isSantaOffer')::boolean, false);$old$,
     $new$PERFORM private.require_santa_wish_offer(v_merchant, v_cart.currency, v_entry, p_cart_id);$new$),
    ('public.commerce_cart_mutate_authorized_impl(uuid,text,integer,jsonb)',
     $old$v_negotiated := (p_command ->> 'negotiatedUnitPriceMinor')::bigint;$old$,
     $new$IF v_line.is_santa_offer AND v_negotiated IS DISTINCT FROM v_line.negotiated_unit_price_minor
        THEN RAISE EXCEPTION 'invalid_line'; END IF;$new$),
    ('public.commerce_cart_create_device_impl(text,jsonb,text)',
     $old$v_is_santa_offer := coalesce((v_line ->> 'isSantaOffer')::boolean, false);$old$,
     $new$PERFORM private.require_santa_wish_offer(v_merchant, p_currency, v_line);$new$),
    ('public.commerce_cart_migrate_legacy_owner_impl(text,text,text,jsonb,text,text)',
     $old$v_is_santa_offer := coalesce((v_line ->> 'isSantaOffer')::boolean, false);$old$,
     $new$IF v_is_santa_offer OR v_line ? 'santaOfferId' THEN RAISE EXCEPTION 'invalid_line'; END IF;$new$)
  ) AS patches(signature, anchor, guard) LOOP
    definition := pg_catalog.pg_get_functiondef(patch.signature::regprocedure);
    IF position(patch.guard IN definition) > 0 THEN CONTINUE; END IF;
    IF (length(definition) - length(replace(definition, patch.anchor, ''))) <> length(patch.anchor) THEN
      RAISE EXCEPTION 'Santa admission guard source mismatch: %', patch.signature;
    END IF;
    EXECUTE replace(definition, patch.anchor, patch.anchor || E'\n    ' || patch.guard);
  END LOOP;
END;
$repair$;
