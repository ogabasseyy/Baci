-- Phase 2 Customizable Pay on Delivery: location & shipping-zone rules.
--
-- Defaults every existing and new merchant to location_mode = 'all' so no
-- existing store behavior changes. When location_mode = 'selected', POD is
-- restricted to matching states/subdivisions, countries, or active shipping
-- zones (using most-specific active shipping-zone match). Store Pickup
-- (delivery_method = 'pickup') always bypasses delivery-location restrictions.

-- 1. Extend pay_on_delivery_settings with location_mode
ALTER TABLE public.pay_on_delivery_settings
  ADD COLUMN IF NOT EXISTS location_mode text NOT NULL DEFAULT 'all'
    CHECK (location_mode IN ('all', 'selected'));

COMMENT ON COLUMN public.pay_on_delivery_settings.location_mode IS
  'all = no delivery-location restriction; selected = restrict non-pickup POD orders to public.pay_on_delivery_locations.';

-- 2. Allowed locations table (shipping zones, countries, or ISO subdivisions)
CREATE TABLE IF NOT EXISTS public.pay_on_delivery_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  location_type text NOT NULL CHECK (location_type IN ('shipping_zone', 'country', 'subdivision')),
  shipping_zone_id uuid NULL REFERENCES public.merchant_shipping_zones(id) ON DELETE CASCADE,
  country_code char(2) NULL CHECK (country_code IS NULL OR country_code ~ '^[A-Z]{2}$'),
  subdivision_code text NULL CHECK (
    subdivision_code IS NULL
    OR (
      subdivision_code ~ '^[A-Z]{2}-[A-Z0-9]{1,3}$'
      AND left(subdivision_code, 2) = country_code
    )
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pay_on_delivery_locations_shape_check CHECK (
    (location_type = 'shipping_zone' AND shipping_zone_id IS NOT NULL AND country_code IS NULL AND subdivision_code IS NULL)
    OR (location_type = 'country' AND shipping_zone_id IS NULL AND country_code IS NOT NULL AND subdivision_code IS NULL)
    OR (location_type = 'subdivision' AND shipping_zone_id IS NULL AND country_code IS NOT NULL AND subdivision_code IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_pay_on_delivery_locations_merchant
  ON public.pay_on_delivery_locations (merchant_id);

CREATE INDEX IF NOT EXISTS idx_pay_on_delivery_locations_zone
  ON public.pay_on_delivery_locations (shipping_zone_id)
  WHERE shipping_zone_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_pay_on_delivery_locations_zone
  ON public.pay_on_delivery_locations (merchant_id, shipping_zone_id)
  WHERE location_type = 'shipping_zone';

CREATE UNIQUE INDEX IF NOT EXISTS uq_pay_on_delivery_locations_country
  ON public.pay_on_delivery_locations (merchant_id, country_code)
  WHERE location_type = 'country';

CREATE UNIQUE INDEX IF NOT EXISTS uq_pay_on_delivery_locations_subdivision
  ON public.pay_on_delivery_locations (merchant_id, subdivision_code)
  WHERE location_type = 'subdivision';

ALTER TABLE public.pay_on_delivery_locations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.pay_on_delivery_locations FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.pay_on_delivery_locations TO authenticated;

DROP POLICY IF EXISTS "Merchants and staff can read pay_on_delivery_locations" ON public.pay_on_delivery_locations;
CREATE POLICY "Merchants and staff can read pay_on_delivery_locations"
  ON public.pay_on_delivery_locations
  FOR SELECT
  TO authenticated
  USING (
    public.check_staff_permission((SELECT auth.uid()), merchant_id, 'settings', 'view')
  );

DROP POLICY IF EXISTS "Merchants and staff can manage pay_on_delivery_locations" ON public.pay_on_delivery_locations;

-- 3. Ownership & zone lifecycle triggers
CREATE OR REPLACE FUNCTION private.validate_pay_on_delivery_location_ownership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.location_type = 'shipping_zone' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.merchant_shipping_zones AS z
      WHERE z.id = NEW.shipping_zone_id
        AND z.merchant_id = NEW.merchant_id
    ) THEN
      RAISE EXCEPTION 'pod_location_zone_mismatch' USING ERRCODE = '23503';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION private.validate_pay_on_delivery_location_ownership() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.validate_pay_on_delivery_location_ownership()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_pay_on_delivery_locations_ownership ON public.pay_on_delivery_locations;
CREATE TRIGGER trg_pay_on_delivery_locations_ownership
  BEFORE INSERT OR UPDATE ON public.pay_on_delivery_locations
  FOR EACH ROW EXECUTE FUNCTION private.validate_pay_on_delivery_location_ownership();

CREATE OR REPLACE FUNCTION private.bump_pod_settings_version_on_zone_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_zone_id uuid;
  v_merchant_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_zone_id := OLD.id;
    v_merchant_id := OLD.merchant_id;
  ELSIF TG_OP = 'UPDATE' AND OLD.active IS DISTINCT FROM NEW.active THEN
    v_zone_id := NEW.id;
    v_merchant_id := NEW.merchant_id;
  ELSE
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.pay_on_delivery_locations AS loc
    WHERE loc.merchant_id = v_merchant_id
      AND loc.shipping_zone_id = v_zone_id
  ) THEN
    UPDATE public.pay_on_delivery_settings
    SET settings_version = settings_version + 1,
        updated_at = now()
    WHERE merchant_id = v_merchant_id;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

ALTER FUNCTION private.bump_pod_settings_version_on_zone_change() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.bump_pod_settings_version_on_zone_change()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_merchant_shipping_zones_pod_location_lifecycle ON public.merchant_shipping_zones;
CREATE TRIGGER trg_merchant_shipping_zones_pod_location_lifecycle
  BEFORE DELETE OR UPDATE OF active ON public.merchant_shipping_zones
  FOR EACH ROW EXECUTE FUNCTION private.bump_pod_settings_version_on_zone_change();

-- 4. Private destination normalizer (mirrors packages/shared/src/contracts/pay-on-delivery/locations.ts)
CREATE OR REPLACE FUNCTION private.normalize_pay_on_delivery_destination_v1(
  p_country text,
  p_state text,
  p_fallback_country text DEFAULT NULL
)
RETURNS TABLE (
  country_code text,
  subdivision_code text
)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_raw_country text := NULLIF(pg_catalog.btrim(COALESCE(p_country, '')), '');
  v_country_token text;
  v_country text := NULL;
  v_raw_state text := NULLIF(pg_catalog.btrim(COALESCE(p_state, '')), '');
  v_state_token text;
  v_subdivision text := NULL;
BEGIN
  IF v_raw_country IS NULL THEN
    v_raw_country := NULLIF(pg_catalog.btrim(COALESCE(p_fallback_country, '')), '');
  END IF;

  IF v_raw_country IS NOT NULL THEN
    IF pg_catalog.upper(v_raw_country) ~ '^[A-Z]{2}$' THEN
      v_country := CASE WHEN pg_catalog.upper(v_raw_country) = 'UK' THEN 'GB' ELSE pg_catalog.upper(v_raw_country) END;
    ELSE
      v_country_token := pg_catalog.btrim(
        pg_catalog.regexp_replace(pg_catalog.lower(v_raw_country), '[^a-z0-9]+', ' ', 'g')
      );
      v_country := CASE v_country_token
        WHEN 'nigeria' THEN 'NG'
        WHEN 'ng' THEN 'NG'
        WHEN 'india' THEN 'IN'
        WHEN 'in' THEN 'IN'
        WHEN 'united arab emirates' THEN 'AE'
        WHEN 'uae' THEN 'AE'
        WHEN 'ae' THEN 'AE'
        WHEN 'ghana' THEN 'GH'
        WHEN 'gh' THEN 'GH'
        WHEN 'kenya' THEN 'KE'
        WHEN 'ke' THEN 'KE'
        WHEN 'south africa' THEN 'ZA'
        WHEN 'za' THEN 'ZA'
        WHEN 'united kingdom' THEN 'GB'
        WHEN 'uk' THEN 'GB'
        WHEN 'gb' THEN 'GB'
        WHEN 'united states' THEN 'US'
        WHEN 'usa' THEN 'US'
        WHEN 'us' THEN 'US'
        WHEN 'canada' THEN 'CA'
        WHEN 'ca' THEN 'CA'
        ELSE NULL
      END;
    END IF;
  END IF;

  IF v_country IS NOT NULL AND v_raw_state IS NOT NULL THEN
    IF pg_catalog.upper(v_raw_state) ~ '^[A-Z]{2}-[A-Z0-9]{1,3}$'
       AND pg_catalog.left(pg_catalog.upper(v_raw_state), 2) = v_country THEN
      v_subdivision := pg_catalog.upper(v_raw_state);
    ELSE
      v_state_token := pg_catalog.btrim(
        pg_catalog.regexp_replace(
          pg_catalog.btrim(
            pg_catalog.regexp_replace(pg_catalog.lower(v_raw_state), '[^a-z0-9]+', ' ', 'g')
          ),
          '\s+(state|province|region)$',
          ''
        )
      );

      IF v_country = 'NG' THEN
        v_subdivision := CASE v_state_token
          WHEN 'abia' THEN 'NG-AB'
          WHEN 'adamawa' THEN 'NG-AD'
          WHEN 'akwa ibom' THEN 'NG-AK'
          WHEN 'anambra' THEN 'NG-AN'
          WHEN 'bauchi' THEN 'NG-BA'
          WHEN 'bayelsa' THEN 'NG-BY'
          WHEN 'benue' THEN 'NG-BE'
          WHEN 'borno' THEN 'NG-BO'
          WHEN 'cross river' THEN 'NG-CR'
          WHEN 'delta' THEN 'NG-DE'
          WHEN 'ebonyi' THEN 'NG-EB'
          WHEN 'edo' THEN 'NG-ED'
          WHEN 'ekiti' THEN 'NG-EK'
          WHEN 'enugu' THEN 'NG-EN'
          WHEN 'abuja fct' THEN 'NG-FC'
          WHEN 'fct' THEN 'NG-FC'
          WHEN 'fct abuja' THEN 'NG-FC'
          WHEN 'abuja' THEN 'NG-FC'
          WHEN 'federal capital territory' THEN 'NG-FC'
          WHEN 'abuja federal capital territory' THEN 'NG-FC'
          WHEN 'gombe' THEN 'NG-GO'
          WHEN 'imo' THEN 'NG-IM'
          WHEN 'jigawa' THEN 'NG-JI'
          WHEN 'kaduna' THEN 'NG-KD'
          WHEN 'kano' THEN 'NG-KN'
          WHEN 'katsina' THEN 'NG-KT'
          WHEN 'kebbi' THEN 'NG-KE'
          WHEN 'kogi' THEN 'NG-KO'
          WHEN 'kwara' THEN 'NG-KW'
          WHEN 'lagos' THEN 'NG-LA'
          WHEN 'nasarawa' THEN 'NG-NA'
          WHEN 'nassarawa' THEN 'NG-NA'
          WHEN 'niger' THEN 'NG-NI'
          WHEN 'ogun' THEN 'NG-OG'
          WHEN 'ondo' THEN 'NG-ON'
          WHEN 'osun' THEN 'NG-OS'
          WHEN 'oyo' THEN 'NG-OY'
          WHEN 'plateau' THEN 'NG-PL'
          WHEN 'rivers' THEN 'NG-RI'
          WHEN 'sokoto' THEN 'NG-SO'
          WHEN 'taraba' THEN 'NG-TA'
          WHEN 'yobe' THEN 'NG-YO'
          WHEN 'zamfara' THEN 'NG-ZA'
          ELSE NULL
        END;
      ELSIF v_country = 'IN' THEN
        v_subdivision := CASE v_state_token
          WHEN 'andhra pradesh' THEN 'IN-AP'
          WHEN 'arunachal pradesh' THEN 'IN-AR'
          WHEN 'assam' THEN 'IN-AS'
          WHEN 'bihar' THEN 'IN-BR'
          WHEN 'chhattisgarh' THEN 'IN-CT'
          WHEN 'goa' THEN 'IN-GA'
          WHEN 'gujarat' THEN 'IN-GJ'
          WHEN 'haryana' THEN 'IN-HR'
          WHEN 'himachal pradesh' THEN 'IN-HP'
          WHEN 'jharkhand' THEN 'IN-JH'
          WHEN 'karnataka' THEN 'IN-KA'
          WHEN 'kerala' THEN 'IN-KL'
          WHEN 'madhya pradesh' THEN 'IN-MP'
          WHEN 'maharashtra' THEN 'IN-MH'
          WHEN 'manipur' THEN 'IN-MN'
          WHEN 'meghalaya' THEN 'IN-ML'
          WHEN 'mizoram' THEN 'IN-MZ'
          WHEN 'nagaland' THEN 'IN-NL'
          WHEN 'odisha' THEN 'IN-OD'
          WHEN 'orissa' THEN 'IN-OD'
          WHEN 'punjab' THEN 'IN-PB'
          WHEN 'rajasthan' THEN 'IN-RJ'
          WHEN 'sikkim' THEN 'IN-SK'
          WHEN 'tamil nadu' THEN 'IN-TN'
          WHEN 'telangana' THEN 'IN-TG'
          WHEN 'tripura' THEN 'IN-TR'
          WHEN 'uttar pradesh' THEN 'IN-UP'
          WHEN 'uttarakhand' THEN 'IN-UT'
          WHEN 'uttaranchal' THEN 'IN-UT'
          WHEN 'west bengal' THEN 'IN-WB'
          WHEN 'andaman and nicobar islands' THEN 'IN-AN'
          WHEN 'andaman nicobar islands' THEN 'IN-AN'
          WHEN 'andaman nicobar' THEN 'IN-AN'
          WHEN 'chandigarh' THEN 'IN-CH'
          WHEN 'dadra and nagar haveli and daman and diu' THEN 'IN-DH'
          WHEN 'dadra and nagar haveli' THEN 'IN-DH'
          WHEN 'daman and diu' THEN 'IN-DH'
          WHEN 'delhi' THEN 'IN-DL'
          WHEN 'nct of delhi' THEN 'IN-DL'
          WHEN 'national capital territory of delhi' THEN 'IN-DL'
          WHEN 'new delhi' THEN 'IN-DL'
          WHEN 'jammu and kashmir' THEN 'IN-JK'
          WHEN 'jammu kashmir' THEN 'IN-JK'
          WHEN 'ladakh' THEN 'IN-LA'
          WHEN 'lakshadweep' THEN 'IN-LD'
          WHEN 'puducherry' THEN 'IN-PY'
          WHEN 'pondicherry' THEN 'IN-PY'
          ELSE NULL
        END;
      ELSIF v_country = 'AE' THEN
        v_subdivision := CASE v_state_token
          WHEN 'abu dhabi' THEN 'AE-AZ'
          WHEN 'abu zaby' THEN 'AE-AZ'
          WHEN 'abudhabi' THEN 'AE-AZ'
          WHEN 'ajman' THEN 'AE-AJ'
          WHEN 'dubai' THEN 'AE-DU'
          WHEN 'dubayy' THEN 'AE-DU'
          WHEN 'fujairah' THEN 'AE-FU'
          WHEN 'al fujairah' THEN 'AE-FU'
          WHEN 'al fujayrah' THEN 'AE-FU'
          WHEN 'ras al khaimah' THEN 'AE-RK'
          WHEN 'ra s al khaymah' THEN 'AE-RK'
          WHEN 'sharjah' THEN 'AE-SH'
          WHEN 'ash shariqah' THEN 'AE-SH'
          WHEN 'umm al quwain' THEN 'AE-UQ'
          WHEN 'umm al qaywayn' THEN 'AE-UQ'
          ELSE NULL
        END;
      END IF;
    END IF;
  END IF;

  RETURN QUERY SELECT v_country, v_subdivision;
END;
$$;

ALTER FUNCTION private.normalize_pay_on_delivery_destination_v1(text, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.normalize_pay_on_delivery_destination_v1(text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;

-- 5. Private location evaluator
CREATE OR REPLACE FUNCTION private.evaluate_pay_on_delivery_location_v1(
  p_merchant_id uuid,
  p_delivery_method text,
  p_country_code text,
  p_subdivision_code text,
  p_require_destination boolean DEFAULT true
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_location_mode text;
  v_delivery_method text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_delivery_method, '')));
  v_country text := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_country_code, ''))), '');
  v_subdivision text := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_subdivision_code, ''))), '');
  v_matched_zone_id uuid;
BEGIN
  IF p_merchant_id IS NULL THEN
    RETURN false;
  END IF;

  IF v_country = 'UK' THEN
    v_country := 'GB';
  END IF;

  SELECT s.location_mode INTO v_location_mode
  FROM public.pay_on_delivery_settings AS s
  WHERE s.merchant_id = p_merchant_id;

  IF COALESCE(v_location_mode, 'all') = 'all' THEN
    RETURN true;
  END IF;

  -- Store Pickup always bypasses delivery-location restrictions.
  IF v_delivery_method = 'pickup' THEN
    RETURN true;
  END IF;

  -- Cart-page checks omit destination before address entry.
  IF v_country IS NULL THEN
    RETURN NOT COALESCE(p_require_destination, true);
  END IF;

  -- Direct country or subdivision allowlist match.
  IF EXISTS (
    SELECT 1
    FROM public.pay_on_delivery_locations AS loc
    WHERE loc.merchant_id = p_merchant_id
      AND (
        (loc.location_type = 'country' AND loc.country_code = v_country)
        OR (
          loc.location_type = 'subdivision'
          AND loc.country_code = v_country
          AND v_subdivision IS NOT NULL
          AND loc.subdivision_code = v_subdivision
        )
      )
  ) THEN
    RETURN true;
  END IF;

  -- Shipping-zone match using most-specific active zone (subdivision > country > rest-of-world, earliest created_at tie-break).
  SELECT z.id INTO v_matched_zone_id
  FROM public.merchant_shipping_zones AS z
  LEFT JOIN public.merchant_shipping_zone_locations AS zl
    ON zl.zone_id = z.id
   AND zl.country_code = v_country
   AND (
     zl.subdivision_code IS NULL
     OR (v_subdivision IS NOT NULL AND zl.subdivision_code = v_subdivision)
   )
  WHERE z.merchant_id = p_merchant_id
    AND z.active IS TRUE
    AND (zl.id IS NOT NULL OR z.is_rest_of_world IS TRUE)
  ORDER BY
    CASE
      WHEN zl.subdivision_code IS NOT NULL AND v_subdivision IS NOT NULL AND zl.subdivision_code = v_subdivision THEN 2
      WHEN zl.id IS NOT NULL AND zl.subdivision_code IS NULL THEN 1
      ELSE 0
    END DESC,
    z.created_at ASC,
    z.id ASC
  LIMIT 1;

  IF v_matched_zone_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.pay_on_delivery_locations AS loc
    WHERE loc.merchant_id = p_merchant_id
      AND loc.location_type = 'shipping_zone'
      AND loc.shipping_zone_id = v_matched_zone_id
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

ALTER FUNCTION private.evaluate_pay_on_delivery_location_v1(uuid, text, text, text, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.evaluate_pay_on_delivery_location_v1(uuid, text, text, text, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

-- 6. Extend public.check_pay_on_delivery_catalog_eligibility_v1 with optional destination params
DROP FUNCTION IF EXISTS public.check_pay_on_delivery_catalog_eligibility_v1(uuid, jsonb, text, numeric);

CREATE OR REPLACE FUNCTION public.check_pay_on_delivery_catalog_eligibility_v1(
  p_merchant_id uuid,
  p_items jsonb,
  p_currency text DEFAULT NULL,
  p_discount_amount numeric DEFAULT 0,
  p_delivery_method text DEFAULT NULL,
  p_country_code text DEFAULT NULL,
  p_subdivision_code text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_all_product_ids uuid[];
  v_total_subtotal numeric(20, 2) := 0;
  v_full_eval jsonb;
  v_item_map jsonb;
  v_pod_product_ids uuid[];
  v_pod_subtotal numeric(20, 2) := 0;
  v_pod_eval jsonb;
  v_pod_summary jsonb := null;
  v_currency text;
  v_require_destination boolean;
  v_location_eligible boolean := true;
  v_final_eligible boolean;
  v_final_reason jsonb;
BEGIN
  IF p_merchant_id IS NULL
     OR p_items IS NULL
     OR pg_catalog.jsonb_typeof(p_items) <> 'array'
     OR pg_catalog.jsonb_array_length(p_items) = 0
     OR pg_catalog.jsonb_array_length(p_items) > 50 THEN
    RETURN jsonb_build_object(
      'eligible', false,
      'reasonCode', 'POD_CART_ITEM_INELIGIBLE',
      'locationEligible', false,
      'ineligibleProductIds', '[]'::jsonb,
      'itemEligibility', '{}'::jsonb,
      'podGroupSummary', null
    );
  END IF;

  WITH parsed AS (
    SELECT
      (elem ->> 'productId')::uuid AS product_id,
      CASE
        WHEN (elem ->> 'variantId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        THEN (elem ->> 'variantId')::uuid
        ELSE NULL
      END AS variant_id,
      CASE
        WHEN (elem ->> 'offerId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        THEN (elem ->> 'offerId')::uuid
        ELSE NULL
      END AS offer_id,
      NULLIF(pg_catalog.btrim(elem ->> 'condition'), '') AS condition,
      GREATEST(1, COALESCE((elem ->> 'quantity')::integer, 1)) AS quantity,
      CASE
        WHEN NULLIF(elem ->> 'negotiatedPrice', '') IS NOT NULL
         AND (elem ->> 'negotiatedPrice')::numeric >= 0
        THEN (elem ->> 'negotiatedPrice')::numeric
        ELSE NULL
      END AS negotiated_price
    FROM pg_catalog.jsonb_array_elements(p_items) AS e(elem)
    WHERE (elem ->> 'productId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  ),
  priced AS (
    SELECT
      pr.product_id,
      pr.quantity,
      CASE
        WHEN pr.negotiated_price IS NOT NULL
         AND pr.negotiated_price <= COALESCE(v.price_override, offer.price, p.price, 0)
        THEN pr.negotiated_price
        ELSE COALESCE(v.price_override, offer.price, p.price, 0)
      END AS unit_price
    FROM parsed AS pr
    LEFT JOIN public.products AS p
      ON p.id = pr.product_id AND p.merchant_id = p_merchant_id
    LEFT JOIN public.product_variants AS v
      ON v.id = pr.variant_id
     AND v.product_id = pr.product_id
     AND v.merchant_id = p_merchant_id
    LEFT JOIN LATERAL (
      SELECT po.price
      FROM public.product_offers AS po
      WHERE pr.variant_id IS NULL
        AND po.product_id = p.id
        AND po.merchant_id = p_merchant_id
        AND po.status = 'active'
        AND (
          (pr.offer_id IS NOT NULL AND po.id = pr.offer_id)
          OR (pr.offer_id IS NULL AND pr.condition IS NOT NULL AND po.condition = pr.condition)
        )
      LIMIT 1
    ) AS offer ON true
  )
  SELECT
    ARRAY_AGG(DISTINCT priced.product_id),
    GREATEST(
      0,
      ROUND(COALESCE(SUM(priced.unit_price * priced.quantity), 0) - GREATEST(0, COALESCE(p_discount_amount, 0)), 2)
    )
  INTO v_all_product_ids, v_total_subtotal
  FROM priced;

  v_full_eval := private.evaluate_pay_on_delivery_catalog_v1(
    p_merchant_id,
    v_all_product_ids,
    v_total_subtotal,
    p_currency
  );

  v_require_destination := (
    NULLIF(pg_catalog.btrim(COALESCE(p_delivery_method, '')), '') IS NOT NULL
    OR NULLIF(pg_catalog.btrim(COALESCE(p_country_code, '')), '') IS NOT NULL
    OR NULLIF(pg_catalog.btrim(COALESCE(p_subdivision_code, '')), '') IS NOT NULL
  );

  v_location_eligible := private.evaluate_pay_on_delivery_location_v1(
    p_merchant_id,
    p_delivery_method,
    p_country_code,
    p_subdivision_code,
    v_require_destination
  );

  v_item_map := COALESCE(v_full_eval -> 'itemEligibility', '{}'::jsonb);
  v_currency := COALESCE(v_full_eval ->> 'currency', 'NGN');

  SELECT ARRAY_AGG(DISTINCT key::uuid)
  INTO v_pod_product_ids
  FROM pg_catalog.jsonb_each_text(v_item_map) AS kv(key, val)
  WHERE kv.val = 'true';

  IF COALESCE(pg_catalog.array_length(v_pod_product_ids, 1), 0) > 0 THEN
    WITH parsed_pod AS (
      SELECT
        (elem ->> 'productId')::uuid AS product_id,
        CASE
          WHEN (elem ->> 'variantId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
          THEN (elem ->> 'variantId')::uuid
          ELSE NULL
        END AS variant_id,
        CASE
          WHEN (elem ->> 'offerId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
          THEN (elem ->> 'offerId')::uuid
          ELSE NULL
        END AS offer_id,
        NULLIF(pg_catalog.btrim(elem ->> 'condition'), '') AS condition,
        GREATEST(1, COALESCE((elem ->> 'quantity')::integer, 1)) AS quantity,
        CASE
          WHEN NULLIF(elem ->> 'negotiatedPrice', '') IS NOT NULL
           AND (elem ->> 'negotiatedPrice')::numeric >= 0
          THEN (elem ->> 'negotiatedPrice')::numeric
          ELSE NULL
        END AS negotiated_price
      FROM pg_catalog.jsonb_array_elements(p_items) AS e(elem)
      WHERE (elem ->> 'productId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        AND (elem ->> 'productId')::uuid = ANY(v_pod_product_ids)
    )
    SELECT GREATEST(
      0,
      ROUND(
        COALESCE(SUM(
          CASE
            WHEN pr.negotiated_price IS NOT NULL
             AND pr.negotiated_price <= COALESCE(v.price_override, offer.price, p.price, 0)
            THEN pr.negotiated_price
            ELSE COALESCE(v.price_override, offer.price, p.price, 0)
          END * pr.quantity
        ), 0) - GREATEST(0, COALESCE(p_discount_amount, 0)),
        2
      )
    )
    INTO v_pod_subtotal
    FROM parsed_pod AS pr
    LEFT JOIN public.products AS p
      ON p.id = pr.product_id AND p.merchant_id = p_merchant_id
    LEFT JOIN public.product_variants AS v
      ON v.id = pr.variant_id
     AND v.product_id = pr.product_id
     AND v.merchant_id = p_merchant_id
    LEFT JOIN LATERAL (
      SELECT po.price
      FROM public.product_offers AS po
      WHERE pr.variant_id IS NULL
        AND po.product_id = p.id
        AND po.merchant_id = p_merchant_id
        AND po.status = 'active'
        AND (
          (pr.offer_id IS NOT NULL AND po.id = pr.offer_id)
          OR (pr.offer_id IS NULL AND pr.condition IS NOT NULL AND po.condition = pr.condition)
        )
      LIMIT 1
    ) AS offer ON true;

    v_pod_eval := private.evaluate_pay_on_delivery_catalog_v1(
      p_merchant_id,
      v_pod_product_ids,
      v_pod_subtotal,
      p_currency
    );

    v_pod_summary := jsonb_build_object(
      'eligible', COALESCE((v_pod_eval ->> 'eligible')::boolean, false) AND v_location_eligible,
      'reasonCode', CASE
        WHEN COALESCE((v_pod_eval ->> 'eligible')::boolean, false) IS TRUE AND NOT v_location_eligible
        THEN to_jsonb('POD_LOCATION_INELIGIBLE'::text)
        ELSE v_pod_eval -> 'reasonCode'
      END,
      'subtotal', to_char(v_pod_subtotal, 'FM99999999999990.00'),
      'minimumProductSubtotal', CASE
        WHEN NULLIF(v_pod_eval ->> 'effectiveMinimum', '') IS NOT NULL
        THEN to_char((v_pod_eval ->> 'effectiveMinimum')::numeric, 'FM99999999999990.00')
        ELSE NULL
      END,
      'maximumProductSubtotal', CASE
        WHEN NULLIF(v_pod_eval ->> 'effectiveMaximum', '') IS NOT NULL
        THEN to_char((v_pod_eval ->> 'effectiveMaximum')::numeric, 'FM99999999999990.00')
        ELSE NULL
      END,
      'currency', v_currency
    );
  END IF;

  v_final_eligible := COALESCE((v_full_eval ->> 'eligible')::boolean, false) AND v_location_eligible;
  v_final_reason := CASE
    WHEN COALESCE((v_full_eval ->> 'eligible')::boolean, false) IS TRUE AND NOT v_location_eligible
    THEN to_jsonb('POD_LOCATION_INELIGIBLE'::text)
    ELSE v_full_eval -> 'reasonCode'
  END;

  RETURN jsonb_build_object(
    'eligible', v_final_eligible,
    'reasonCode', v_final_reason,
    'locationEligible', v_location_eligible,
    'ineligibleProductIds', COALESCE(v_full_eval -> 'ineligibleProductIds', '[]'::jsonb),
    'itemEligibility', v_item_map,
    'podGroupSummary', v_pod_summary
  );
END;
$$;

ALTER FUNCTION public.check_pay_on_delivery_catalog_eligibility_v1(uuid, jsonb, text, numeric, text, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.check_pay_on_delivery_catalog_eligibility_v1(uuid, jsonb, text, numeric, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.check_pay_on_delivery_catalog_eligibility_v1(uuid, jsonb, text, numeric, text, text, text)
  TO anon, authenticated;

-- 7. Extend update_pay_on_delivery_settings_v1 with optional location_mode & locations replacement
DROP FUNCTION IF EXISTS public.update_pay_on_delivery_settings_v1(uuid, bigint, boolean, numeric, numeric, text);

CREATE OR REPLACE FUNCTION public.update_pay_on_delivery_settings_v1(
  p_merchant_id uuid,
  p_expected_settings_version bigint,
  p_enabled boolean,
  p_minimum_product_subtotal numeric,
  p_maximum_product_subtotal numeric,
  p_currency text DEFAULT NULL,
  p_location_mode text DEFAULT NULL,
  p_locations jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_settings public.pay_on_delivery_settings%ROWTYPE;
  v_currency text;
  v_location_mode text;
  v_allow_count integer;
  v_loc jsonb;
  v_loc_type text;
  v_zone_id uuid;
  v_country text;
  v_subdivision text;
BEGIN
  IF v_actor IS NULL
     OR NOT public.check_staff_permission(v_actor, p_merchant_id, 'settings', 'edit') THEN
    RAISE EXCEPTION 'pod_forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_location_mode IS NOT NULL AND p_location_mode NOT IN ('all', 'selected') THEN
    RAISE EXCEPTION 'pod_invalid_location_mode' USING ERRCODE = '22023';
  END IF;

  IF p_locations IS NOT NULL AND (
    pg_catalog.jsonb_typeof(p_locations) <> 'array'
    OR pg_catalog.jsonb_array_length(p_locations) > 200
  ) THEN
    RAISE EXCEPTION 'pod_invalid_locations' USING ERRCODE = '22023';
  END IF;

  -- Lock referenced shipping zones in deterministic ID order before locking settings
  -- to prevent lock-order deadlocks with concurrent shipping-zone deletions.
  IF p_locations IS NOT NULL THEN
    PERFORM 1
    FROM public.merchant_shipping_zones AS z
    WHERE z.merchant_id = p_merchant_id
      AND z.id IN (
        SELECT DISTINCT (elem ->> 'shippingZoneId')::uuid
        FROM pg_catalog.jsonb_array_elements(p_locations) AS elem
        WHERE pg_catalog.jsonb_typeof(elem) = 'object'
          AND elem ->> 'locationType' = 'shipping_zone'
          AND pg_catalog.regexp_replace(COALESCE(elem ->> 'shippingZoneId', ''), '-', '', 'g') ~* '^[0-9a-f]{32}$'
      )
    ORDER BY z.id
    FOR KEY SHARE;
  END IF;

  INSERT INTO public.pay_on_delivery_settings (merchant_id)
  VALUES (p_merchant_id)
  ON CONFLICT (merchant_id) DO NOTHING;

  SELECT * INTO v_settings
  FROM public.pay_on_delivery_settings
  WHERE merchant_id = p_merchant_id
  FOR UPDATE;

  IF v_settings.settings_version IS DISTINCT FROM p_expected_settings_version THEN
    RAISE EXCEPTION 'pod_settings_version_conflict' USING ERRCODE = '40001';
  END IF;

  v_currency := COALESCE(
    NULLIF(pg_catalog.upper(pg_catalog.btrim(p_currency)), ''),
    v_settings.currency
  );
  v_location_mode := COALESCE(p_location_mode, v_settings.location_mode);

  IF v_currency IS DISTINCT FROM v_settings.currency THEN
    UPDATE public.pay_on_delivery_rules
    SET minimum_product_subtotal = NULL,
        maximum_product_subtotal = NULL,
        row_version = row_version + 1,
        updated_at = now()
    WHERE merchant_id = p_merchant_id
      AND (minimum_product_subtotal IS NOT NULL OR maximum_product_subtotal IS NOT NULL);
  END IF;

  IF p_locations IS NOT NULL THEN
    DELETE FROM public.pay_on_delivery_locations
    WHERE merchant_id = p_merchant_id;

    FOR v_loc IN SELECT elem FROM pg_catalog.jsonb_array_elements(p_locations) AS e(elem)
    LOOP
      v_loc_type := v_loc ->> 'locationType';
      v_zone_id := CASE
        WHEN NULLIF(v_loc ->> 'shippingZoneId', '') IS NOT NULL THEN (v_loc ->> 'shippingZoneId')::uuid
        ELSE NULL
      END;
      v_country := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(v_loc ->> 'countryCode', ''))), '');
      IF v_country = 'UK' THEN
        v_country := 'GB';
      END IF;
      v_subdivision := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(v_loc ->> 'subdivisionCode', ''))), '');

      INSERT INTO public.pay_on_delivery_locations (
        merchant_id,
        location_type,
        shipping_zone_id,
        country_code,
        subdivision_code
      ) VALUES (
        p_merchant_id,
        v_loc_type,
        v_zone_id,
        v_country,
        v_subdivision
      )
      ON CONFLICT DO NOTHING;
    END LOOP;
  END IF;

  UPDATE public.pay_on_delivery_settings
  SET minimum_product_subtotal = p_minimum_product_subtotal,
      maximum_product_subtotal = p_maximum_product_subtotal,
      currency = v_currency,
      location_mode = v_location_mode,
      settings_version = settings_version + 1,
      updated_at = now(),
      updated_by = v_actor
  WHERE merchant_id = p_merchant_id
  RETURNING * INTO v_settings;

  BEGIN
    PERFORM pg_catalog.set_config('baci.pod_settings_rpc_active', 'on', true);
    INSERT INTO public.merchant_feature_settings (merchant_id, pay_on_delivery_enabled)
    VALUES (p_merchant_id, p_enabled)
    ON CONFLICT (merchant_id) DO UPDATE
    SET pay_on_delivery_enabled = EXCLUDED.pay_on_delivery_enabled,
        updated_at = now();
    PERFORM pg_catalog.set_config('baci.pod_settings_rpc_active', 'off', true);
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config('baci.pod_settings_rpc_active', 'off', true);
    RAISE;
  END;

  SELECT COUNT(*)::integer INTO v_allow_count
  FROM public.pay_on_delivery_rules
  WHERE merchant_id = p_merchant_id AND active IS TRUE AND effect = 'allow';

  RETURN jsonb_build_object(
    'masterEnabled', p_enabled,
    'minimumProductSubtotal', CASE
      WHEN v_settings.minimum_product_subtotal IS NOT NULL
      THEN to_char(v_settings.minimum_product_subtotal, 'FM99999999999990.00')
      ELSE NULL
    END,
    'maximumProductSubtotal', CASE
      WHEN v_settings.maximum_product_subtotal IS NOT NULL
      THEN to_char(v_settings.maximum_product_subtotal, 'FM99999999999990.00')
      ELSE NULL
    END,
    'currency', v_settings.currency,
    'locationMode', v_settings.location_mode,
    'settingsVersion', v_settings.settings_version,
    'activeAllowRuleCount', v_allow_count
  );
END;
$$;

ALTER FUNCTION public.update_pay_on_delivery_settings_v1(uuid, bigint, boolean, numeric, numeric, text, text, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.update_pay_on_delivery_settings_v1(uuid, bigint, boolean, numeric, numeric, text, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_pay_on_delivery_settings_v1(uuid, bigint, boolean, numeric, numeric, text, text, jsonb)
  TO authenticated;

-- 8. Enforce location rules in deferred POD order validation and re-enqueue on delivery_method/shipping_address updates
CREATE OR REPLACE FUNCTION private.validate_order_pay_on_delivery_catalog(
  p_order_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_merchant_country text;
  v_product_ids uuid[];
  v_vat_relief numeric(20, 2) := 0;
  v_merchandise_discount numeric(20, 2) := 0;
  v_merchandise_subtotal numeric(20, 2);
  v_eval jsonb;
  v_reason text;
  v_dest_country text;
  v_dest_subdivision text;
  v_effective_delivery_method text;
  v_location_eligible boolean;
BEGIN
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id;

  IF NOT FOUND OR NOT private.is_pay_on_delivery_method(v_order.payment_method) THEN
    RETURN;
  END IF;

  IF pg_catalog.jsonb_typeof(v_order.ad_tracking) = 'object'
     AND pg_catalog.jsonb_typeof(v_order.ad_tracking -> 'baci_transaction_discount') = 'object'
     AND pg_catalog.jsonb_typeof(v_order.ad_tracking -> 'baci_transaction_discount' -> 'lineDiscounts') = 'array' THEN
    SELECT COALESCE(
      SUM(
        CASE
          WHEN pg_catalog.jsonb_typeof(elem) = 'object'
               AND pg_catalog.jsonb_typeof(elem -> 'vatRelief') = 'number'
               AND (elem ->> 'vatRelief')::numeric > 0
            THEN (elem ->> 'vatRelief')::numeric
          ELSE 0
        END
      ),
      0
    )
    INTO v_vat_relief
    FROM pg_catalog.jsonb_array_elements(
      v_order.ad_tracking -> 'baci_transaction_discount' -> 'lineDiscounts'
    ) AS elem;
  END IF;

  v_merchandise_discount := GREATEST(
    0,
    GREATEST(0, COALESCE(v_order.discount_amount, 0)) - LEAST(GREATEST(0, COALESCE(v_order.discount_amount, 0)), v_vat_relief)
  );

  SELECT
    ARRAY_AGG(DISTINCT oi.product_id) FILTER (WHERE oi.product_id IS NOT NULL),
    GREATEST(
      0,
      ROUND(
        COALESCE(SUM(oi.price * oi.quantity), 0) - v_merchandise_discount,
        2
      )
    )
  INTO v_product_ids, v_merchandise_subtotal
  FROM public.order_items AS oi
  WHERE oi.order_id = v_order.id;

  IF COALESCE(pg_catalog.array_length(v_product_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'pod_cart_item_ineligible' USING ERRCODE = 'P0001';
  END IF;

  v_eval := private.evaluate_pay_on_delivery_catalog_v1(
    v_order.merchant_id,
    v_product_ids,
    v_merchandise_subtotal,
    v_order.currency
  );

  IF COALESCE((v_eval ->> 'eligible')::boolean, false) IS NOT TRUE THEN
    v_reason := COALESCE(v_eval ->> 'reasonCode', 'POD_CART_ITEM_INELIGIBLE');
    CASE v_reason
      WHEN 'POD_DISABLED' THEN
        RAISE EXCEPTION 'pay_on_delivery_disabled' USING ERRCODE = 'P0001';
      WHEN 'POD_PRODUCT_SUBTOTAL_BELOW_MINIMUM' THEN
        RAISE EXCEPTION 'pod_subtotal_below_minimum' USING ERRCODE = 'P0001';
      WHEN 'POD_PRODUCT_SUBTOTAL_ABOVE_MAXIMUM' THEN
        RAISE EXCEPTION 'pod_subtotal_above_maximum' USING ERRCODE = 'P0001';
      WHEN 'POD_CURRENCY_UNSUPPORTED' THEN
        RAISE EXCEPTION 'pod_currency_unsupported' USING ERRCODE = 'P0001';
      ELSE
        RAISE EXCEPTION 'pod_cart_item_ineligible' USING ERRCODE = 'P0001';
    END CASE;
  END IF;

  -- Enforce location rules (Store Pickup bypasses delivery-location restrictions).
  SELECT m.country INTO v_merchant_country
  FROM public.merchants AS m
  WHERE m.id = v_order.merchant_id;

  SELECT d.country_code, d.subdivision_code
  INTO v_dest_country, v_dest_subdivision
  FROM private.normalize_pay_on_delivery_destination_v1(
    COALESCE(
      NULLIF(trim(v_order.shipping_address ->> 'countryCode'), ''),
      NULLIF(trim(v_order.shipping_address ->> 'country_code'), ''),
      NULLIF(trim(v_order.shipping_address ->> 'country'), '')
    ),
    COALESCE(
      NULLIF(trim(v_order.shipping_address ->> 'subdivisionCode'), ''),
      NULLIF(trim(v_order.shipping_address ->> 'subdivision_code'), ''),
      NULLIF(trim(v_order.shipping_address ->> 'state'), '')
    ),
    v_merchant_country
  ) AS d;

  v_effective_delivery_method := lower(trim(COALESCE(v_order.delivery_method, '')));
  IF v_effective_delivery_method = 'pickup_station'
     AND (
       v_order.shipping_provider = 'MERCHANT_PICKUP'
       OR (
         v_order.shipping_rate_id IS NOT NULL
         AND EXISTS (
           SELECT 1
           FROM public.merchant_shipping_rates AS r
           WHERE r.id = v_order.shipping_rate_id
             AND r.merchant_id = v_order.merchant_id
             AND r.kind = 'pickup'
         )
       )
     ) THEN
    v_effective_delivery_method := 'pickup';
  END IF;

  v_location_eligible := private.evaluate_pay_on_delivery_location_v1(
    v_order.merchant_id,
    v_effective_delivery_method,
    v_dest_country,
    v_dest_subdivision,
    true
  );

  IF v_location_eligible IS NOT TRUE THEN
    RAISE EXCEPTION 'pod_location_ineligible' USING ERRCODE = 'P0001';
  END IF;
END;
$$;

ALTER FUNCTION private.validate_order_pay_on_delivery_catalog(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.validate_order_pay_on_delivery_catalog(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.enforce_order_pay_on_delivery_catalog_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.is_pay_on_delivery_method(NEW.payment_method) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.merchant_id IS NOT DISTINCT FROM NEW.merchant_id
     AND private.is_pay_on_delivery_method(OLD.payment_method)
     AND OLD.discount_amount IS NOT DISTINCT FROM NEW.discount_amount
     AND OLD.currency IS NOT DISTINCT FROM NEW.currency
     AND OLD.ad_tracking IS NOT DISTINCT FROM NEW.ad_tracking
     AND OLD.delivery_method IS NOT DISTINCT FROM NEW.delivery_method
     AND OLD.shipping_address IS NOT DISTINCT FROM NEW.shipping_address
     AND (OLD.shipping_provider = 'MERCHANT_PICKUP') IS NOT DISTINCT FROM (NEW.shipping_provider = 'MERCHANT_PICKUP')
     AND (
       OLD.shipping_rate_id IS NOT DISTINCT FROM NEW.shipping_rate_id
       OR (OLD.shipping_rate_id IS NOT NULL AND NEW.shipping_rate_id IS NULL)
     ) THEN
    RETURN NULL;
  END IF;

  PERFORM private.enqueue_pay_on_delivery_order_validation(NEW.id);
  RETURN NULL;
END;
$$;

ALTER FUNCTION private.enforce_order_pay_on_delivery_catalog_rules() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.enforce_order_pay_on_delivery_catalog_rules()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS orders_enforce_pay_on_delivery_catalog_rules ON public.orders;
CREATE TRIGGER orders_enforce_pay_on_delivery_catalog_rules
  AFTER INSERT OR UPDATE OF merchant_id, payment_method, discount_amount, currency, ad_tracking, delivery_method, shipping_address, shipping_provider, shipping_rate_id ON public.orders
  FOR EACH ROW EXECUTE FUNCTION private.enforce_order_pay_on_delivery_catalog_rules();
