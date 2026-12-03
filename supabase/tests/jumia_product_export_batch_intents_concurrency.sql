-- Two independent backends race the same normalized intent key. The first
-- transaction stays open until the second is observed waiting on its lock.
\if :{?dblink_password}
\else
\set dblink_password postgres
\endif
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
\ir pgtap_public_execute.sql
SET search_path = public, extensions;
SELECT plan(22);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'dblink') THEN
    CREATE EXTENSION dblink;
    PERFORM pg_catalog.set_config('baci.jumia_r2_drop_dblink', 'true', false);
  ELSE
    PERFORM pg_catalog.set_config('baci.jumia_r2_drop_dblink', 'false', false);
  END IF;
END $$;
-- libpq keyword/value syntax requires escaping both quotes and backslashes.
CREATE FUNCTION pg_temp.jumia_conn_value(v text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT chr(39) || replace(replace(v, chr(92), chr(92)||chr(92)), chr(39), chr(92)||chr(39)) || chr(39);
$$;
SELECT pg_catalog.set_config('baci.jumia_r2_dblink_password', :'dblink_password', false) IS NOT NULL;
SELECT pg_catalog.set_config('baci.jumia_r2_socket_host', :'HOST', false) IS NOT NULL;
-- An exception may occur after just one connection opens. Do not mask the
-- original error by disconnecting a peer that was never established.
CREATE FUNCTION pg_temp.jumia_disconnect_open(VARIADIC names text[]) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  connection_name text;
BEGIN
  FOREACH connection_name IN ARRAY names LOOP
    IF connection_name = ANY(COALESCE(dblink_get_connections(), ARRAY[]::text[])) THEN
      PERFORM dblink_disconnect(connection_name);
    END IF;
  END LOOP;
END;
$$;
CREATE FUNCTION pg_temp.jumia_dblink_conn() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT format('host=%s port=%s dbname=%s user=%s password=%s',
    pg_temp.jumia_conn_value(COALESCE(host(inet_server_addr()), current_setting('baci.jumia_r2_socket_host'))),
    pg_temp.jumia_conn_value(current_setting('port')), pg_temp.jumia_conn_value(current_database()),
    pg_temp.jumia_conn_value(current_user), pg_temp.jumia_conn_value(current_setting('baci.jumia_r2_dblink_password')));
$$;

BEGIN;
DELETE FROM public.jumia_product_export_batch_items
WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.jumia_product_export_batch_feeds
WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.jumia_product_export_batches
WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.jumia_product_export_selections
WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.products WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.categories WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.marketplace_integrations WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.merchants WHERE id = '22222222-2222-4222-8222-222222222221';
DELETE FROM auth.users WHERE id = '11111111-1111-4111-8111-111111111221';
INSERT INTO auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) VALUES (
  '11111111-1111-4111-8111-111111111221', '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'jumia-batch-race@example.test', 'test',
  now(), now(), now(), '{}'::jsonb, '{}'::jsonb
);
INSERT INTO public.merchants (
  id, user_id, email, business_name, slug, plan_tier, premium_features
) VALUES (
  '22222222-2222-4222-8222-222222222221', '11111111-1111-4111-8111-111111111221',
  'jumia-batch-race@example.test', 'Batch Race', 'jumia-batch-race', 'pro', '[]'
);
INSERT INTO public.categories (id, merchant_id, name, slug, is_active) VALUES (
  '33333333-3333-4333-8333-333333333221', '22222222-2222-4222-8222-222222222221',
  'Gaming', 'batch-race-gaming', true
);
INSERT INTO public.products (
  id, merchant_id, name, description, price, status, sku, stock,
  stock_quantity, manage_stock, has_variants, category, category_id, images
) VALUES (
  '44444444-4444-4444-8444-444444444221', '22222222-2222-4222-8222-222222222221',
  'Race controller', 'Controller', 12000, 'active', 'RACE-1', 5, 5, true, false,
  'Gaming', '33333333-3333-4333-8333-333333333221', '[]'::jsonb
);
INSERT INTO public.marketplace_integrations (
  id, merchant_id, platform, shop_id, marketplace_key, country_code, is_active
) VALUES (
  '55555555-5555-4555-8555-555555555221', '22222222-2222-4222-8222-222222222221',
  'jumia', 'shop-batch-race', 'business-client-race', 'NG', true
);
SELECT pg_catalog.set_config('request.jwt.claims', jsonb_build_object(
  'role', 'authenticated', 'sub', '11111111-1111-4111-8111-111111111221'
)::text, true);
SELECT pg_catalog.set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111221', true);
SELECT pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('test.jumia_batch_race_selection', selection_id::text, false)
FROM public.create_jumia_product_export_selection(
  '22222222-2222-4222-8222-222222222221',
  '33333333-3333-4333-8333-333333333221'
);
RESET ROLE;
COMMIT;

DO $race$
DECLARE
  v_connection text;
  v_a_pid integer;
  v_b_pid integer;
  v_intent jsonb;
  v_query text;
  v_a_status text;
  v_a_replayed boolean;
  v_b_status text;
  v_b_replayed boolean;
  v_blocked boolean := false;
  v_spins integer;
BEGIN
  v_connection := pg_temp.jumia_dblink_conn();
  PERFORM dblink_connect('jumia_r2_a', v_connection);
  PERFORM dblink_connect('jumia_r2_b', v_connection);
  SELECT pid INTO v_a_pid FROM dblink('jumia_r2_a', 'SELECT pg_catalog.pg_backend_pid()') AS t(pid integer);
  SELECT pid INTO v_b_pid FROM dblink('jumia_r2_b', 'SELECT pg_catalog.pg_backend_pid()') AS t(pid integer);
  v_intent := jsonb_build_object(
    'merchantId', '22222222-2222-4222-8222-222222222221',
    'integrationId', '55555555-5555-4555-8555-555555555221',
    'businessClientCode', 'business-client-race',
    'idempotencyKey', 'jumia-race-key-001',
    'selectionId', current_setting('test.jumia_batch_race_selection'),
    'sourceCategoryId', '33333333-3333-4333-8333-333333333221',
    'productIds', jsonb_build_array('44444444-4444-4444-8444-444444444221'),
    'sourceVersions', (SELECT jsonb_agg(jsonb_build_object(
      'productId', item.product_id, 'sourceVersion', item.source_version
    ) ORDER BY item.product_id)
      FROM public.jumia_product_export_selection_items AS item
      WHERE item.selection_id = current_setting('test.jumia_batch_race_selection')::uuid),
    'items', jsonb_build_array(jsonb_build_object(
      'productId', '44444444-4444-4444-8444-444444444221', 'variantId', NULL,
      'parentSku', 'RACE-1', 'sellerSku', 'RACE-1', 'jumiaCategoryCode', '1900',
      'mappingIntent', '{}'::jsonb
    ))
  );
  v_query := format(
    'SELECT status, replayed FROM public.create_jumia_product_export_batch_intent(%L::jsonb)',
    v_intent::text
  );
  PERFORM dblink_exec('jumia_r2_a', 'SET ROLE authenticated');
  PERFORM dblink_exec('jumia_r2_b', 'SET ROLE authenticated');
  PERFORM dblink_exec('jumia_r2_a', $claims$SET request.jwt.claims = '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}'$claims$);
  PERFORM dblink_exec('jumia_r2_a', $claim$SET request.jwt.claim.sub = '11111111-1111-4111-8111-111111111221'$claim$);
  PERFORM dblink_exec('jumia_r2_b', $claims$SET request.jwt.claims = '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}'$claims$);
  PERFORM dblink_exec('jumia_r2_b', $claim$SET request.jwt.claim.sub = '11111111-1111-4111-8111-111111111221'$claim$);
  PERFORM dblink_exec('jumia_r2_a', 'BEGIN');
  SELECT status, replayed INTO v_a_status, v_a_replayed
  FROM dblink('jumia_r2_a', v_query) AS result(status text, replayed boolean);
  IF v_a_status <> 'preflight' OR v_a_replayed THEN
    RAISE EXCEPTION 'first concurrent intent did not create exactly one preflight batch';
  END IF;
  PERFORM dblink_send_query('jumia_r2_b', v_query);
  FOR v_spins IN 1..300 LOOP
    IF v_a_pid = ANY(pg_catalog.pg_blocking_pids(v_b_pid)) THEN
      v_blocked := true;
      EXIT;
    END IF;
    PERFORM pg_catalog.pg_sleep(0.01);
  END LOOP;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'second same-key intent did not wait for the first transaction';
  END IF;
  PERFORM dblink_exec('jumia_r2_a', 'COMMIT');
  SELECT status, replayed INTO v_b_status, v_b_replayed
  FROM dblink_get_result('jumia_r2_b') AS result(status text, replayed boolean);
  PERFORM * FROM dblink_get_result('jumia_r2_b') AS result(status text, replayed boolean);
  IF v_b_status <> 'preflight' OR NOT v_b_replayed THEN
    RAISE EXCEPTION 'racing same-key request did not replay the original batch';
  END IF;
  PERFORM pg_catalog.set_config('test.jumia_batch_race_result',
    v_a_status || ':' || v_a_replayed::text || '|' || v_b_status || ':' || v_b_replayed::text, false);
  PERFORM dblink_disconnect('jumia_r2_a');
  PERFORM dblink_disconnect('jumia_r2_b');
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_temp.jumia_disconnect_open('jumia_r2_a', 'jumia_r2_b');
  RAISE;
END;
$race$;

SELECT is(current_setting('test.jumia_batch_race_result'), 'preflight:false|preflight:true',
  'two concurrent equivalent requests persist one batch and the second observes replay');
SELECT is((SELECT count(*)::integer FROM public.jumia_product_export_batches
  WHERE merchant_id = '22222222-2222-4222-8222-222222222221'
    AND idempotency_key = 'jumia-race-key-001'), 1,
  'concurrent same-key requests leave exactly one durable intent');

DO $source_race$
DECLARE
  v_connection text;
  v_create_pid integer;
  v_update_pid integer;
  v_intent jsonb;
  v_query text;
  v_blocked boolean := false;
  v_spins integer;
  v_updated_id uuid;
BEGIN
  v_connection := pg_temp.jumia_dblink_conn();
  PERFORM dblink_connect('jumia_source_create', v_connection);
  PERFORM dblink_connect('jumia_source_update', v_connection);
  SELECT pid INTO v_create_pid FROM dblink('jumia_source_create',
    'SELECT pg_catalog.pg_backend_pid()') AS t(pid integer);
  SELECT pid INTO v_update_pid FROM dblink('jumia_source_update',
    'SELECT pg_catalog.pg_backend_pid()') AS t(pid integer);
  v_intent := jsonb_build_object(
    'merchantId', '22222222-2222-4222-8222-222222222221',
    'integrationId', '55555555-5555-4555-8555-555555555221',
    'businessClientCode', 'business-client-race',
    'idempotencyKey', 'jumia-source-lock-key-001',
    'selectionId', current_setting('test.jumia_batch_race_selection'),
    'sourceCategoryId', '33333333-3333-4333-8333-333333333221',
    'productIds', jsonb_build_array('44444444-4444-4444-8444-444444444221'),
    'sourceVersions', (SELECT jsonb_agg(jsonb_build_object(
      'productId', item.product_id, 'sourceVersion', item.source_version
    ) ORDER BY item.product_id)
      FROM public.jumia_product_export_selection_items AS item
      WHERE item.selection_id = current_setting('test.jumia_batch_race_selection')::uuid),
    'items', jsonb_build_array(jsonb_build_object(
      'productId', '44444444-4444-4444-8444-444444444221', 'variantId', NULL,
      'parentSku', 'RACE-1', 'sellerSku', 'RACE-1', 'jumiaCategoryCode', '1900',
      'mappingIntent', '{}'::jsonb
    ))
  );
  v_query := format(
    'SELECT status, replayed FROM public.create_jumia_product_export_batch_intent(%L::jsonb)',
    v_intent::text
  );
  PERFORM dblink_exec('jumia_source_create', 'SET ROLE authenticated');
  PERFORM dblink_exec('jumia_source_create', $claims$SET request.jwt.claims = '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}'$claims$);
  PERFORM dblink_exec('jumia_source_create', $claim$SET request.jwt.claim.sub = '11111111-1111-4111-8111-111111111221'$claim$);
  PERFORM dblink_exec('jumia_source_create', 'BEGIN');
  IF NOT EXISTS (
    SELECT 1 FROM dblink('jumia_source_create', v_query) AS result(status text, replayed boolean)
    WHERE result.status = 'preflight' AND NOT result.replayed
  ) THEN
    RAISE EXCEPTION 'source-race intent was not accepted before concurrent update';
  END IF;
  PERFORM dblink_send_query('jumia_source_update',
    'UPDATE public.products SET sku = ''RACE-1-CONCURRENT'' WHERE id = ''44444444-4444-4444-8444-444444444221'' RETURNING id');
  FOR v_spins IN 1..300 LOOP
    IF v_create_pid = ANY(pg_catalog.pg_blocking_pids(v_update_pid)) THEN
      v_blocked := true;
      EXIT;
    END IF;
    PERFORM pg_catalog.pg_sleep(0.01);
  END LOOP;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'concurrent product mutation did not wait for the captured source intent';
  END IF;
  PERFORM dblink_exec('jumia_source_create', 'COMMIT');
  SELECT updated.id INTO v_updated_id
  FROM dblink_get_result('jumia_source_update') AS updated(id uuid);
  PERFORM * FROM dblink_get_result('jumia_source_update') AS updated(id uuid);
  IF v_updated_id <> '44444444-4444-4444-8444-444444444221'::uuid THEN
    RAISE EXCEPTION 'concurrent source update failed after batch capture committed';
  END IF;
  PERFORM pg_catalog.set_config('test.jumia_source_race_intent', v_intent::text, false);
  PERFORM pg_catalog.set_config('test.jumia_source_race_blocked', v_blocked::text, false);
  PERFORM dblink_disconnect('jumia_source_create');
  PERFORM dblink_disconnect('jumia_source_update');
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_temp.jumia_disconnect_open('jumia_source_create', 'jumia_source_update');
  RAISE;
END;
$source_race$;

SELECT is(current_setting('test.jumia_source_race_blocked'), 'true',
  'source mutation waits until bounded canonical snapshot intent commits');
BEGIN;
SELECT pg_catalog.set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}', true);
SELECT pg_catalog.set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111221', true);
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT * FROM public.create_jumia_product_export_batch_intent(
    jsonb_set(current_setting('test.jumia_source_race_intent')::jsonb,
      '{idempotencyKey}', '"jumia-source-now-stale-002"'::jsonb)
  )$$,
  '22023', 'Jumia selection source is stale or out of scope',
  'a new intent rejects the version changed immediately after its captured commit'
);
RESET ROLE;
COMMIT;

BEGIN;
SELECT pg_catalog.set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}', true);
SELECT pg_catalog.set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111221', true);
SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('test.jumia_deactivation_race_selection', selection_id::text, false)
FROM public.create_jumia_product_export_selection(
  '22222222-2222-4222-8222-222222222221',
  '33333333-3333-4333-8333-333333333221'
);
RESET ROLE;
COMMIT;

DO $deactivation_race$
DECLARE
  v_connection text;
  v_create_pid integer;
  v_update_pid integer;
  v_intent jsonb;
  v_query text;
  v_batch_id uuid;
  v_deactivated_id uuid;
  v_status text;
  v_blocked boolean := false;
  v_spins integer;
BEGIN
  v_connection := pg_temp.jumia_dblink_conn();
  PERFORM dblink_connect('jumia_deactivate_create', v_connection);
  PERFORM dblink_connect('jumia_deactivate_update', v_connection);
  SELECT pid INTO v_create_pid FROM dblink('jumia_deactivate_create',
    'SELECT pg_catalog.pg_backend_pid()') AS t(pid integer);
  SELECT pid INTO v_update_pid FROM dblink('jumia_deactivate_update',
    'SELECT pg_catalog.pg_backend_pid()') AS t(pid integer);
  v_intent := jsonb_build_object(
    'merchantId', '22222222-2222-4222-8222-222222222221',
    'integrationId', '55555555-5555-4555-8555-555555555221',
    'businessClientCode', 'business-client-race',
    'idempotencyKey', 'jumia-deactivation-race-key-001',
    'selectionId', current_setting('test.jumia_deactivation_race_selection'),
    'sourceCategoryId', '33333333-3333-4333-8333-333333333221',
    'productIds', jsonb_build_array('44444444-4444-4444-8444-444444444221'),
    'sourceVersions', (SELECT jsonb_agg(jsonb_build_object(
      'productId', item.product_id, 'sourceVersion', item.source_version
    ) ORDER BY item.product_id)
      FROM public.jumia_product_export_selection_items AS item
      WHERE item.selection_id = current_setting('test.jumia_deactivation_race_selection')::uuid),
    'items', jsonb_build_array(jsonb_build_object(
      'productId', '44444444-4444-4444-8444-444444444221', 'variantId', NULL,
      'parentSku', 'RACE-1', 'sellerSku', 'RACE-DEACTIVATION-1',
      'jumiaCategoryCode', '1900', 'mappingIntent', '{}'::jsonb
    ))
  );
  v_query := format(
    'SELECT batch_id, status FROM public.create_jumia_product_export_batch_intent(%L::jsonb)',
    v_intent::text
  );
  PERFORM dblink_exec('jumia_deactivate_create', 'SET ROLE authenticated');
  PERFORM dblink_exec('jumia_deactivate_create',
    $claims$SET request.jwt.claims = '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}'$claims$);
  PERFORM dblink_exec('jumia_deactivate_create',
    $claim$SET request.jwt.claim.sub = '11111111-1111-4111-8111-111111111221'$claim$);
  PERFORM dblink_exec('jumia_deactivate_create', 'BEGIN');
  SELECT batch_id, status INTO v_batch_id, v_status
  FROM dblink('jumia_deactivate_create', v_query) AS result(batch_id uuid, status text);
  IF v_status <> 'preflight' THEN
    RAISE EXCEPTION 'create/deactivation race did not capture a preflight intent';
  END IF;
  PERFORM dblink_send_query('jumia_deactivate_update',
    'UPDATE public.marketplace_integrations SET is_active = false WHERE id = ''55555555-5555-4555-8555-555555555221'' RETURNING id');
  FOR v_spins IN 1..300 LOOP
    IF v_create_pid = ANY(pg_catalog.pg_blocking_pids(v_update_pid)) THEN
      v_blocked := true;
      EXIT;
    END IF;
    PERFORM pg_catalog.pg_sleep(0.01);
  END LOOP;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'deactivation did not wait for the accepted intent transaction';
  END IF;
  PERFORM dblink_exec('jumia_deactivate_create', 'COMMIT');
  SELECT result.id INTO v_deactivated_id
  FROM dblink_get_result('jumia_deactivate_update') AS result(id uuid);
  PERFORM * FROM dblink_get_result('jumia_deactivate_update') AS result(id uuid);
  IF v_deactivated_id <> '55555555-5555-4555-8555-555555555221'::uuid THEN
    RAISE EXCEPTION 'integration deactivation failed after accepted intent committed';
  END IF;
  PERFORM set_config('test.jumia_deactivation_race_batch_id', v_batch_id::text, false);
  PERFORM set_config('test.jumia_deactivation_race_intent', v_intent::text, false);
  PERFORM set_config('test.jumia_deactivation_race_blocked', v_blocked::text, false);
  PERFORM dblink_disconnect('jumia_deactivate_create');
  PERFORM dblink_disconnect('jumia_deactivate_update');
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_temp.jumia_disconnect_open('jumia_deactivate_create', 'jumia_deactivate_update');
  RAISE;
END;
$deactivation_race$;

SELECT is(current_setting('test.jumia_deactivation_race_blocked'), 'true',
  'integration deactivation waits for an in-flight accepted intent');
SELECT is((SELECT status FROM public.jumia_product_export_batches
  WHERE id = current_setting('test.jumia_deactivation_race_batch_id')::uuid), 'cancelled',
  'deactivation fences an intent committed immediately before disconnect');
SELECT is((SELECT cancelled_items FROM public.jumia_product_export_batches
  WHERE id = current_setting('test.jumia_deactivation_race_batch_id')::uuid), 1,
  'deactivation persists the full unsent tally from the accepted intent');
BEGIN;
SELECT pg_catalog.set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}', true);
SELECT pg_catalog.set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111221', true);
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT * FROM public.create_jumia_product_export_batch_intent(
    jsonb_set(current_setting('test.jumia_deactivation_race_intent')::jsonb,
      '{idempotencyKey}', '"jumia-after-deactivation-rejected"'::jsonb)
  )$$,
  '55000', 'Jumia integration destination unavailable',
  'creation that linearizes after deactivation is rejected'
);
RESET ROLE;
COMMIT;

-- A catalog writer holds the variant before DELETE; its installed media trigger
-- takes the parent row. Acceptance must not wait on the child while holding it.
UPDATE public.marketplace_integrations SET is_active = true
WHERE id = '55555555-5555-4555-8555-555555555221';
UPDATE public.products SET has_variants = true
WHERE id = '44444444-4444-4444-8444-444444444221';
INSERT INTO public.product_variants (
  id, product_id, merchant_id, attributes, sku, stock_quantity, primary_image
) VALUES
  ('99999999-9999-4999-8999-999999999221', '44444444-4444-4444-8444-444444444221',
   '22222222-2222-4222-8222-222222222221', '{"color":"Black"}', 'RACE-BLACK', 5, 'https://example.test/black.jpg'),
  ('99999999-9999-4999-8999-999999999222', '44444444-4444-4444-8444-444444444221',
   '22222222-2222-4222-8222-222222222221', '{"color":"Blue"}', 'RACE-BLUE', 5, 'https://example.test/blue.jpg');
SELECT ok((SELECT color_images ? 'Black' AND color_images ? 'Blue' FROM public.products
  WHERE id = '44444444-4444-4444-8444-444444444221'),
  'installed catalog trigger projects both variant colors before contention');

-- Build the client contract from the R1 selection and the currently sellable
-- fixture variants. Calling this again after DELETE is an actual selection reload.
CREATE FUNCTION pg_temp.variant_race_intent(p_key text, p_selection uuid)
RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT current_setting('test.jumia_source_race_intent')::jsonb || jsonb_build_object(
    'idempotencyKey', p_key, 'selectionId', p_selection,
    'sourceVersions', jsonb_build_array(jsonb_build_object(
      'productId', item.product_id, 'sourceVersion', item.source_version)),
    'items', (SELECT jsonb_agg(jsonb_build_object(
      'productId', item.product_id, 'variantId', variant.id, 'parentSku', 'RACE-1-CONCURRENT',
      'sellerSku', variant.sku, 'jumiaCategoryCode', '1900', 'mappingIntent', '{}'::jsonb
    ) ORDER BY variant.id)
      FROM public.product_variants AS variant WHERE variant.product_id = item.product_id
        AND NOT COALESCE(variant.is_inventory_anchor, false))
  )
  FROM public.jumia_product_export_selection_items AS item
  WHERE item.selection_id = p_selection AND item.product_id = '44444444-4444-4444-8444-444444444221';
$$;

BEGIN;
SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}', true);
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111221', true);
SET LOCAL ROLE authenticated;
SELECT selection_id AS before_delete_selection FROM public.create_jumia_product_export_selection(
  '22222222-2222-4222-8222-222222222221', '33333333-3333-4333-8333-333333333221')
\gset
RESET ROLE;
SELECT set_config('test.jumia_variant_history',
  pg_temp.variant_race_intent('jumia-variant-history', :'before_delete_selection')::text, false);
SELECT set_config('test.jumia_variant_fresh', jsonb_set(current_setting('test.jumia_variant_history')::jsonb,
  '{idempotencyKey}', '"jumia-variant-fresh"')::text, false);
SET LOCAL ROLE authenticated;
SELECT batch_id AS variant_history_batch FROM public.create_jumia_product_export_batch_intent(
  current_setting('test.jumia_variant_history')::jsonb)
\gset
COMMIT;

CREATE TEMP VIEW jumia_variant_row_counts AS
SELECT ARRAY[
  (SELECT count(*) FROM public.jumia_product_export_batches WHERE merchant_id = '22222222-2222-4222-8222-222222222221'),
  (SELECT count(*) FROM public.jumia_product_export_batch_items WHERE merchant_id = '22222222-2222-4222-8222-222222222221'),
  (SELECT count(*) FROM public.jumia_product_export_batch_feeds WHERE merchant_id = '22222222-2222-4222-8222-222222222221')
] AS counts;
SELECT counts AS before_contention FROM jumia_variant_row_counts
\gset

SELECT dblink_connect('jumia_variant_delete', pg_temp.jumia_dblink_conn());
SELECT dblink_exec('jumia_variant_delete', 'BEGIN');
SELECT id FROM dblink('jumia_variant_delete',
  'SELECT id FROM public.product_variants WHERE id = ''99999999-9999-4999-8999-999999999221'' FOR UPDATE'
) AS locked_variant(id uuid);

BEGIN;
-- This is only a watchdog: a blocking implementation gets 57014, not our
-- domain-specific 55P03. No lock_timeout is used to simulate NOWAIT.
SET LOCAL statement_timeout = '3s';
SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}', true);
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111221', true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT replayed FROM public.create_jumia_product_export_batch_intent(
  current_setting('test.jumia_variant_history')::jsonb)), true,
  'an existing equivalent key replays even while the source variant is locked');
SELECT throws_ok($$SELECT * FROM public.create_jumia_product_export_batch_intent(
  current_setting('test.jumia_variant_fresh')::jsonb)$$,
  '55P03', 'Jumia selection source is busy; reload and retry',
  'fresh acceptance returns a retryable contention error without waiting on the held variant');
RESET ROLE;
SELECT is((SELECT counts FROM jumia_variant_row_counts), :'before_contention'::bigint[],
  'contention leaves no batch, item or feed side effects');
SELECT throws_ok($$DELETE FROM public.products WHERE id = '44444444-4444-4444-8444-444444444221'$$,
  '55P03', 'Jumia product history is busy; retry deletion',
  'product deletion never holds history waiting for the competing catalog variant transaction');
SELECT ok(EXISTS (SELECT 1 FROM public.jumia_product_export_batch_items
  WHERE batch_id = :'variant_history_batch' AND product_id IS NOT NULL
    AND variant_id = '99999999-9999-4999-8999-999999999221'),
  'failed concurrent product delete leaves both history links intact');
SELECT is(dblink_exec('jumia_variant_delete',
  'DELETE FROM public.product_variants WHERE id = ''99999999-9999-4999-8999-999999999221'''),
  'DELETE 1', 'catalog DELETE can complete before the calling transaction ends');
SELECT dblink_exec('jumia_variant_delete', 'COMMIT');
SELECT dblink_disconnect('jumia_variant_delete');
SELECT ok((SELECT NOT (color_images ? 'Black') AND color_images ? 'Blue' FROM public.products
  WHERE id = '44444444-4444-4444-8444-444444444221'),
  'the real catalog trigger removed only the deleted variant media');
SELECT ok(EXISTS (
  SELECT 1 FROM public.jumia_product_export_batch_items
  WHERE batch_id = :'variant_history_batch' AND product_id = '44444444-4444-4444-8444-444444444221'
    AND variant_id IS NULL AND source_product_id = '44444444-4444-4444-8444-444444444221'
    AND source_variant_id = '99999999-9999-4999-8999-999999999221'
), 'variant deletion preserves the product link and immutable source identities');
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT * FROM public.create_jumia_product_export_batch_intent(
  current_setting('test.jumia_variant_fresh')::jsonb)$$,
  '22023', 'Jumia selection source is stale or out of scope',
  'after deletion a stale selection is rejected, not mistaken for contention');
SELECT selection_id AS after_delete_selection FROM public.create_jumia_product_export_selection(
  '22222222-2222-4222-8222-222222222221', '33333333-3333-4333-8333-333333333221')
\gset
RESET ROLE;
SELECT pg_temp.variant_race_intent('jumia-variant-fresh', :'after_delete_selection') AS reloaded
\gset
SET LOCAL ROLE authenticated;
SELECT ok((SELECT status = 'preflight' AND total_items = 1 AND NOT replayed
  FROM public.create_jumia_product_export_batch_intent(:'reloaded'::jsonb)),
  'the same fresh key succeeds once for the surviving variant after selection reload');
RESET ROLE;
COMMIT;

SELECT set_config('test.jumia_expiry_intent', :'reloaded', false) IS NOT NULL;
-- Advance each expiry to the instant the waiter is demonstrably blocked,
-- strictly after the RPC's statement timestamp, before releasing integration.
DO $expiry$
DECLARE
  v_base jsonb := current_setting('test.jumia_expiry_intent')::jsonb;
  v_case text;
  v_result text;
  v_sender_pid integer;
  v_lock_pid integer;
  v_spin integer;
BEGIN
  PERFORM dblink_connect('jumia_clock_lock', pg_temp.jumia_dblink_conn());
  PERFORM dblink_connect('jumia_clock_create', pg_temp.jumia_dblink_conn());
  SELECT pid INTO v_sender_pid FROM dblink('jumia_clock_create','SELECT pg_backend_pid()') AS r(pid integer);
  SELECT pid INTO v_lock_pid FROM dblink('jumia_clock_lock','SELECT pg_backend_pid()') AS r(pid integer);
  PERFORM dblink_exec('jumia_clock_create','SET ROLE authenticated');
  PERFORM dblink_exec('jumia_clock_create',$jwt$SET request.jwt.claims = '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}'$jwt$);
  PERFORM dblink_exec('jumia_clock_create',$sub$SET request.jwt.claim.sub = '11111111-1111-4111-8111-111111111221'$sub$);
  FOREACH v_case IN ARRAY ARRAY['plan','selection'] LOOP
    PERFORM dblink_exec('jumia_clock_lock','BEGIN');
    PERFORM * FROM dblink('jumia_clock_lock', format(
      'SELECT id FROM public.marketplace_integrations WHERE id=%L FOR UPDATE', v_base->>'integrationId')) AS r(id uuid);
    PERFORM dblink_send_query('jumia_clock_create',format(
      'SELECT status FROM public.create_jumia_product_export_batch_intent(%L::jsonb)',
      v_base || jsonb_build_object('idempotencyKey','wait-expiry-' || v_case)));
    FOR v_spin IN 1..300 LOOP
      EXIT WHEN v_lock_pid = ANY(pg_blocking_pids(v_sender_pid));
      PERFORM pg_sleep(0.01);
    END LOOP;
    IF NOT v_lock_pid = ANY(pg_blocking_pids(v_sender_pid)) THEN
      RAISE EXCEPTION 'fresh request did not block on integration';
    END IF;
    IF v_case = 'plan' THEN
      PERFORM dblink_exec('jumia_clock_lock', format(
        'UPDATE public.merchants SET plan_expires_at=clock_timestamp() WHERE id=%L',v_base->>'merchantId'));
    ELSE
      PERFORM dblink_exec('jumia_clock_lock', format(
        'UPDATE public.jumia_product_export_selections SET expires_at=clock_timestamp() WHERE id=%L',v_base->>'selectionId'));
    END IF;
    PERFORM dblink_exec('jumia_clock_lock','COMMIT');
    BEGIN
      SELECT status INTO v_result FROM dblink_get_result('jumia_clock_create') AS r(status text);
    EXCEPTION WHEN OTHERS THEN
      v_result := SQLSTATE || ':' || SQLERRM;
    END;
    PERFORM * FROM dblink_get_result('jumia_clock_create') AS r(status text);
    PERFORM set_config('test.jumia_wait_expiry_' || v_case, v_result, false);
    IF v_case = 'plan' THEN
      PERFORM dblink_exec('jumia_clock_lock',format(
        'UPDATE public.merchants SET plan_expires_at=NULL WHERE id=%L',v_base->>'merchantId'));
    END IF;
  END LOOP;
  PERFORM dblink_disconnect('jumia_clock_lock');
  PERFORM dblink_disconnect('jumia_clock_create');
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_temp.jumia_disconnect_open('jumia_clock_lock', 'jumia_clock_create');
  RAISE;
END;
$expiry$;
SELECT is(current_setting('test.jumia_wait_expiry_plan'), '42501:Marketplace sync entitlement required',
  'a plan expiring while the new intent waits cannot authorize fresh work');
SELECT is(current_setting('test.jumia_wait_expiry_selection'), '22023:Jumia selection is unavailable or expired',
  'a selection expiring while the new intent waits cannot authorize fresh work');

DELETE FROM public.products WHERE id = '44444444-4444-4444-8444-444444444221';
SELECT ok((SELECT count(*) = 2 AND bool_and(product_id IS NULL AND variant_id IS NULL
  AND source_product_id IS NOT NULL AND source_variant_id IS NOT NULL)
  FROM public.jumia_product_export_batch_items WHERE batch_id = :'variant_history_batch'),
  'a clean parent deletion retry preserves both immutable source identities for every linked variant');

DELETE FROM public.jumia_product_export_batch_items
WHERE batch_id IN (SELECT id FROM public.jumia_product_export_batches
  WHERE merchant_id = '22222222-2222-4222-8222-222222222221');
DELETE FROM public.jumia_product_export_batch_feeds
WHERE batch_id IN (SELECT id FROM public.jumia_product_export_batches
  WHERE merchant_id = '22222222-2222-4222-8222-222222222221');
DELETE FROM public.jumia_product_export_batches WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.jumia_product_export_selections WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.products WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.categories WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.marketplace_integrations WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.merchants WHERE id = '22222222-2222-4222-8222-222222222221';
DELETE FROM auth.users WHERE id = '11111111-1111-4111-8111-111111111221';
SELECT * FROM finish();

DO $$
BEGIN
  IF current_setting('baci.jumia_r2_drop_dblink') = 'true' THEN
    DROP EXTENSION dblink;
  END IF;
END $$;
