-- Transactional SQL regression test for Phase 2 Customizable Pay on Delivery
-- location & shipping-zone rules, Store Pickup bypass, and order enforcement.
BEGIN;

DO $$
DECLARE
  v_merchant uuid := gen_random_uuid();
  v_other_merchant uuid := gen_random_uuid();
  v_prod uuid := gen_random_uuid();
  v_zone_lagos uuid := gen_random_uuid();
  v_zone_nigeria uuid := gen_random_uuid();
  v_zone_other uuid := gen_random_uuid();
  v_order_pickup uuid := gen_random_uuid();
  v_order_lagos uuid := gen_random_uuid();
  v_order_abuja uuid := gen_random_uuid();
  v_pickup_rate uuid := gen_random_uuid();
  v_order_merchant_pickup uuid := gen_random_uuid();
  v_order_carrier_station uuid := gen_random_uuid();
  v_order_france uuid := gen_random_uuid();
  v_eval jsonb;
  v_ver_before bigint;
  v_ver_after bigint;
BEGIN
  -- Canonical audit triggers on merchants/products/orders require a JWT actor.
  PERFORM pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);

  INSERT INTO public.merchants (id, email, business_name, slug, country, payout_currency)
  VALUES
    (v_merchant, 'pod-p2-' || left(v_merchant::text, 8) || '@example.test', 'POD Phase2 Store', 'pod-p2-' || left(v_merchant::text, 8), 'NG', 'NGN'),
    (v_other_merchant, 'pod-p2-other-' || left(v_other_merchant::text, 8) || '@example.test', 'POD Phase2 Other', 'pod-p2-other-' || left(v_other_merchant::text, 8), 'NG', 'NGN');

  INSERT INTO public.merchant_feature_settings (merchant_id, pay_on_delivery_enabled)
  VALUES (v_merchant, true)
  ON CONFLICT (merchant_id) DO UPDATE SET pay_on_delivery_enabled = true;

  INSERT INTO public.pay_on_delivery_settings (merchant_id, currency, location_mode)
  VALUES (v_merchant, 'NGN', 'all')
  ON CONFLICT (merchant_id) DO UPDATE SET currency = 'NGN', location_mode = 'all';

  INSERT INTO public.products (id, merchant_id, name, slug, price, status)
  VALUES (v_prod, v_merchant, 'Test Charger', 'test-chg-' || left(v_merchant::text, 6), 25000, 'active');

  INSERT INTO public.pay_on_delivery_rules (merchant_id, target_type, effect, active)
  VALUES (v_merchant, 'all', 'allow', true);

  -- 1. location_mode = 'all' allows any delivery destination
  v_eval := public.check_pay_on_delivery_catalog_eligibility_v1(
    v_merchant,
    jsonb_build_array(jsonb_build_object('productId', v_prod, 'quantity', 1)),
    'NGN',
    0,
    'door',
    'NG',
    'NG-FC'
  );
  IF (v_eval ->> 'eligible')::boolean IS NOT TRUE OR (v_eval ->> 'locationEligible')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected location_mode=all to allow NG-FC, got: %', v_eval;
  END IF;

  -- 2. Switch to location_mode = 'selected' with NG-LA (Lagos) only
  UPDATE public.pay_on_delivery_settings
  SET location_mode = 'selected'
  WHERE merchant_id = v_merchant;

  INSERT INTO public.pay_on_delivery_locations (merchant_id, location_type, country_code, subdivision_code)
  VALUES (v_merchant, 'subdivision', 'NG', 'NG-LA');

  -- 2a. Cart-page check (no destination passed) stays locationEligible = true
  v_eval := public.check_pay_on_delivery_catalog_eligibility_v1(
    v_merchant,
    jsonb_build_array(jsonb_build_object('productId', v_prod, 'quantity', 1)),
    'NGN',
    0
  );
  IF (v_eval ->> 'eligible')::boolean IS NOT TRUE OR (v_eval ->> 'locationEligible')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected cart check without destination to remain eligible, got: %', v_eval;
  END IF;

  -- 2b. Door delivery to NG-LA passes
  v_eval := public.check_pay_on_delivery_catalog_eligibility_v1(
    v_merchant,
    jsonb_build_array(jsonb_build_object('productId', v_prod, 'quantity', 1)),
    'NGN',
    0,
    'door',
    'NG',
    'NG-LA'
  );
  IF (v_eval ->> 'eligible')::boolean IS NOT TRUE OR (v_eval ->> 'locationEligible')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected NG-LA door delivery to be eligible, got: %', v_eval;
  END IF;

  -- 2c. Door delivery to NG-FC fails with POD_LOCATION_INELIGIBLE
  v_eval := public.check_pay_on_delivery_catalog_eligibility_v1(
    v_merchant,
    jsonb_build_array(jsonb_build_object('productId', v_prod, 'quantity', 1)),
    'NGN',
    0,
    'door',
    'NG',
    'NG-FC'
  );
  IF (v_eval ->> 'eligible')::boolean IS NOT FALSE
     OR (v_eval ->> 'reasonCode') IS DISTINCT FROM 'POD_LOCATION_INELIGIBLE'
     OR (v_eval ->> 'locationEligible')::boolean IS NOT FALSE
     OR (v_eval -> 'podGroupSummary' ->> 'reasonCode') IS DISTINCT FROM 'POD_LOCATION_INELIGIBLE' THEN
    RAISE EXCEPTION 'Expected NG-FC door delivery to fail with POD_LOCATION_INELIGIBLE, got: %', v_eval;
  END IF;

  -- 2d. Store Pickup ALWAYS bypasses delivery-location restrictions
  v_eval := public.check_pay_on_delivery_catalog_eligibility_v1(
    v_merchant,
    jsonb_build_array(jsonb_build_object('productId', v_prod, 'quantity', 1)),
    'NGN',
    0,
    'pickup',
    'NG',
    'NG-FC'
  );
  IF (v_eval ->> 'eligible')::boolean IS NOT TRUE OR (v_eval ->> 'locationEligible')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected Store Pickup to bypass location restriction, got: %', v_eval;
  END IF;

  -- 2e. Mismatched countryCode + subdivisionCode must not match the active NG-LA subdivision rule
  IF private.evaluate_pay_on_delivery_location_v1(v_merchant, 'door', 'IN', 'NG-LA', true) THEN
    RAISE EXCEPTION 'Expected mismatched country IN with active NG-LA subdivision rule to be ineligible';
  END IF;

  -- 3. Shipping zone matching uses most-specific active zone precedence
  DELETE FROM public.pay_on_delivery_locations WHERE merchant_id = v_merchant;

  INSERT INTO public.merchant_shipping_zones (id, merchant_id, name, is_rest_of_world, active)
  VALUES
    (v_zone_nigeria, v_merchant, 'Rest of Nigeria', false, true),
    (v_zone_lagos, v_merchant, 'Lagos Express', false, true),
    (v_zone_other, v_other_merchant, 'Foreign Zone', false, true);

  INSERT INTO public.merchant_shipping_zone_locations (zone_id, country_code, subdivision_code)
  VALUES
    (v_zone_nigeria, 'NG', NULL),
    (v_zone_lagos, 'NG', 'NG-LA');

  -- Cross-tenant zone insert must fail
  BEGIN
    INSERT INTO public.pay_on_delivery_locations (merchant_id, location_type, shipping_zone_id)
    VALUES (v_merchant, 'shipping_zone', v_zone_other);
    RAISE EXCEPTION 'Expected cross-tenant shipping_zone_id to be rejected';
  EXCEPTION WHEN SQLSTATE '23503' THEN
    IF SQLERRM <> 'pod_location_zone_mismatch' THEN
      RAISE;
    END IF;
  END;

  INSERT INTO public.pay_on_delivery_locations (merchant_id, location_type, shipping_zone_id)
  VALUES (v_merchant, 'shipping_zone', v_zone_lagos);

  -- NG-LA matches Lagos Express (allowed); NG-FC matches Rest of Nigeria (not allowed)
  IF private.evaluate_pay_on_delivery_location_v1(v_merchant, 'door', 'NG', 'NG-LA', true) IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected Lagos Express zone to allow NG-LA';
  END IF;
  IF private.evaluate_pay_on_delivery_location_v1(v_merchant, 'door', 'NG', 'NG-FC', true) IS NOT FALSE THEN
    RAISE EXCEPTION 'Expected Rest of Nigeria zone to deny NG-FC when only Lagos Express is allowed';
  END IF;

  -- Deactivating Lagos Express bumps settings_version and denies NG-LA
  SELECT settings_version INTO v_ver_before
  FROM public.pay_on_delivery_settings
  WHERE merchant_id = v_merchant;

  UPDATE public.merchant_shipping_zones
  SET active = false
  WHERE id = v_zone_lagos;

  SELECT settings_version INTO v_ver_after
  FROM public.pay_on_delivery_settings
  WHERE merchant_id = v_merchant;

  IF v_ver_after <= v_ver_before THEN
    RAISE EXCEPTION 'Expected deactivating referenced shipping zone to advance settings_version';
  END IF;
  IF private.evaluate_pay_on_delivery_location_v1(v_merchant, 'door', 'NG', 'NG-LA', true) IS NOT FALSE THEN
    RAISE EXCEPTION 'Expected deactivated shipping zone to stop allowing NG-LA';
  END IF;

  -- Re-activate Lagos Express for order trigger tests
  UPDATE public.merchant_shipping_zones
  SET active = true
  WHERE id = v_zone_lagos;

  -- 4. Order DB trigger enforcement:
  -- 4a. Door delivery to "Lagos State" succeeds (normalized to NG-LA via merchant country fallback)
  SET CONSTRAINTS ALL DEFERRED;
  INSERT INTO public.orders (
    id, merchant_id, order_number, customer_name, customer_email,
    subtotal, total, currency, payment_method, payment_status, shipping_status,
    delivery_method, shipping_address
  ) VALUES (
    v_order_lagos, v_merchant, 'POD-LOC-LA-' || left(v_order_lagos::text, 8),
    'Lagos Buyer', 'lagos@example.test', 25000, 25000, 'NGN', 'pay_on_delivery', 'unpaid', 'pending',
    'door', jsonb_build_object('state', 'Lagos State', 'city', 'Ikeja')
  );
  INSERT INTO public.order_items (order_id, product_id, name, quantity, price)
  VALUES (v_order_lagos, v_prod, 'Test Charger', 1, 25000);
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;

  -- 4b. Store Pickup succeeds even with an Abuja shipping_address
  INSERT INTO public.orders (
    id, merchant_id, order_number, customer_name, customer_email,
    subtotal, total, currency, payment_method, payment_status, shipping_status,
    delivery_method, shipping_address
  ) VALUES (
    v_order_pickup, v_merchant, 'POD-LOC-PK-' || left(v_order_pickup::text, 8),
    'Pickup Buyer', 'pickup@example.test', 25000, 25000, 'NGN', 'pay_on_delivery', 'unpaid', 'pending',
    'pickup', jsonb_build_object('state', 'FCT - Abuja', 'country', 'Nigeria')
  );
  INSERT INTO public.order_items (order_id, product_id, name, quantity, price)
  VALUES (v_order_pickup, v_prod, 'Test Charger', 1, 25000);
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;

  -- 4c. Door delivery to Abuja fails closed with pod_location_ineligible
  BEGIN
    SET CONSTRAINTS ALL DEFERRED;
    INSERT INTO public.orders (
      id, merchant_id, order_number, customer_name, customer_email,
      subtotal, total, currency, payment_method, payment_status, shipping_status,
      delivery_method, shipping_address
    ) VALUES (
      v_order_abuja, v_merchant, 'POD-LOC-AB-' || left(v_order_abuja::text, 8),
      'Abuja Buyer', 'abuja@example.test', 25000, 25000, 'NGN', 'pay_on_delivery', 'unpaid', 'pending',
      'door', jsonb_build_object('state', 'FCT - Abuja', 'country', 'Nigeria')
    );
    INSERT INTO public.order_items (order_id, product_id, name, quantity, price)
    VALUES (v_order_abuja, v_prod, 'Test Charger', 1, 25000);
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'Expected Abuja door delivery POD order to be rejected';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM <> 'pod_location_ineligible' THEN
      RAISE;
    END IF;
  END;
  SET CONSTRAINTS ALL DEFERRED;

  -- 4d. Mutating an existing pickup POD order to door delivery in Abuja fails closed
  BEGIN
    SET CONSTRAINTS ALL DEFERRED;
    UPDATE public.orders
    SET delivery_method = 'door'
    WHERE id = v_order_pickup;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'Expected mutating pickup POD order to ineligible door destination to be rejected';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM <> 'pod_location_ineligible' THEN
      RAISE;
    END IF;
  END;
  SET CONSTRAINTS ALL DEFERRED;

  -- 4e. Merchant store-pickup rate (pickup_station + kind='pickup' rate) bypasses location restrictions
  INSERT INTO public.merchant_shipping_rates (id, merchant_id, zone_id, name, kind, currency, base_amount, active, pickup_address)
  VALUES (v_pickup_rate, v_merchant, v_zone_lagos, 'Ikeja Store Pickup', 'pickup', 'NGN', 0, true, jsonb_build_object('label', 'Ikeja Store', 'address', '12 Allen Avenue, Ikeja'));

  INSERT INTO public.orders (
    id, merchant_id, order_number, customer_name, customer_email,
    subtotal, total, currency, payment_method, payment_status, shipping_status,
    delivery_method, shipping_rate_id, shipping_address
  ) VALUES (
    v_order_merchant_pickup, v_merchant, 'POD-LOC-MP-' || left(v_order_merchant_pickup::text, 8),
    'Merchant Pickup Buyer', 'mpickup@example.test', 25000, 25000, 'NGN', 'pay_on_delivery', 'unpaid', 'pending',
    'pickup_station', v_pickup_rate, jsonb_build_object('state', 'FCT - Abuja', 'country', 'Nigeria')
  );
  INSERT INTO public.order_items (order_id, product_id, name, quantity, price)
  VALUES (v_order_merchant_pickup, v_prod, 'Test Charger', 1, 25000);
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;

  -- Deleting a referenced merchant pickup rate (ON DELETE SET NULL) must not fail historical POD orders
  DELETE FROM public.merchant_shipping_rates WHERE id = v_pickup_rate;
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;

  -- 4f. Carrier station pickup (pickup_station without a merchant pickup rate) does NOT bypass location restrictions
  BEGIN
    SET CONSTRAINTS ALL DEFERRED;
    INSERT INTO public.orders (
      id, merchant_id, order_number, customer_name, customer_email,
      subtotal, total, currency, payment_method, payment_status, shipping_status,
      delivery_method, shipping_address
    ) VALUES (
      v_order_carrier_station, v_merchant, 'POD-LOC-CS-' || left(v_order_carrier_station::text, 8),
      'Carrier Station Buyer', 'cstation@example.test', 25000, 25000, 'NGN', 'pay_on_delivery', 'unpaid', 'pending',
      'pickup_station', jsonb_build_object('state', 'FCT - Abuja', 'country', 'Nigeria')
    );
    INSERT INTO public.order_items (order_id, product_id, name, quantity, price)
    VALUES (v_order_carrier_station, v_prod, 'Test Charger', 1, 25000);
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'Expected carrier pickup_station POD order in Abuja to be rejected';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM <> 'pod_location_ineligible' THEN
      RAISE;
    END IF;
  END;
  SET CONSTRAINTS ALL DEFERRED;

  -- 4g. Canonical camelCase countryCode ('FR') matches allowed country location even when country name is 'France'
  INSERT INTO public.pay_on_delivery_locations (merchant_id, location_type, country_code)
  VALUES (v_merchant, 'country', 'FR');

  INSERT INTO public.orders (
    id, merchant_id, order_number, customer_name, customer_email,
    subtotal, total, currency, payment_method, payment_status, shipping_status,
    delivery_method, shipping_address
  ) VALUES (
    v_order_france, v_merchant, 'POD-LOC-FR-' || left(v_order_france::text, 8),
    'France Buyer', 'france@example.test', 25000, 25000, 'NGN', 'pay_on_delivery', 'unpaid', 'pending',
    'door', jsonb_build_object('countryCode', 'FR', 'country', 'France', 'state', 'Ile-de-France')
  );
  INSERT INTO public.order_items (order_id, product_id, name, quantity, price)
  VALUES (v_order_france, v_prod, 'Test Charger', 1, 25000);
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;

  -- 5. Indian ampersand state aliases normalize identically to shared resolver
  PERFORM 1
  FROM private.normalize_pay_on_delivery_destination_v1('India', 'Jammu & Kashmir', NULL)
  WHERE country_code = 'IN' AND subdivision_code = 'IN-JK';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expected Jammu & Kashmir to normalize to IN-JK';
  END IF;

  PERFORM 1
  FROM private.normalize_pay_on_delivery_destination_v1('India', 'Andaman & Nicobar Islands', NULL)
  WHERE country_code = 'IN' AND subdivision_code = 'IN-AN';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expected Andaman & Nicobar Islands to normalize to IN-AN';
  END IF;

  PERFORM 1
  FROM private.normalize_pay_on_delivery_destination_v1('India', 'Andaman Nicobar', NULL)
  WHERE country_code = 'IN' AND subdivision_code = 'IN-AN';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expected Andaman Nicobar to normalize to IN-AN';
  END IF;

  PERFORM 1
  FROM private.normalize_pay_on_delivery_destination_v1('Nigeria', 'NG LA', NULL)
  WHERE country_code = 'NG' AND subdivision_code IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expected space-separated NG LA not to resolve as a subdivision';
  END IF;
END;
$$;

ROLLBACK;
