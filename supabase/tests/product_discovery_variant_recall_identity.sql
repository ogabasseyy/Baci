BEGIN;
SET LOCAL ROLE service_role;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);

-- Identity ranking runs under its own merchant so stocked-cap assertions
-- in the companion file keep their exact row counts.
INSERT INTO public.merchants (id, email, business_name, slug, is_published, plan_tier)
VALUES (
  'cb58d110-0000-4000-8000-000000000203',
  'identity-test@example.test',
  'Identity Test Merchant',
  'identity-test-merchant',
  true,
  'pro'
);

-- Joint-verdict fixtures live under a second merchant so the single-branch
-- order assertions above keep their exact row counts.
INSERT INTO public.merchants (id, email, business_name, slug, is_published, plan_tier)
VALUES (
  'cb58d110-0000-4000-8000-000000000204',
  'joint-test@example.test',
  'Joint Test Merchant',
  'joint-test-merchant',
  true,
  'pro'
);

-- Exclusion fixtures live under a third merchant: every variant satisfies
-- the attribute filter, so only the exclusion tier orders the window.
INSERT INTO public.merchants (id, email, business_name, slug, is_published, plan_tier)
VALUES (
  'cb58d110-0000-4000-8000-000000000205',
  'excluded-test@example.test',
  'Excluded Test Merchant',
  'excluded-test-merchant',
  true,
  'pro'
);

-- Every variant below exactly satisfies storage_gb=256, so identity alone
-- orders the window: the verified phone first, unverified rows next
-- (fail open), type- and brand-contradicted rows last.
INSERT INTO public.products
  (id, merchant_id, name, slug, brand, category, price, status, has_variants, manage_stock, inventory_tracking_policy, discovery_metadata)
VALUES
  ('cb58d110-0000-4000-8000-000000000231', 'cb58d110-0000-4000-8000-000000000203',
   'Identity phone', 'identity-phone', 'Acme', 'Smartphones', 50000, 'active', true, true, 'off',
   '{"product_type":"phone","model":"A1","compatible_with":["USB-C dock"]}'),
  ('cb58d110-0000-4000-8000-000000000232', 'cb58d110-0000-4000-8000-000000000203',
   'Identity laptop', 'identity-laptop', 'Acme', 'Laptops', 90000, 'active', true, true, 'off',
   '{"product_type":"laptop"}'),
  ('cb58d110-0000-4000-8000-000000000233', 'cb58d110-0000-4000-8000-000000000203',
   'Untyped gadget', 'untyped-gadget', NULL, NULL, 10000, 'active', true, true, 'off', '{}'),
  ('cb58d110-0000-4000-8000-000000000234', 'cb58d110-0000-4000-8000-000000000203',
   'Category phone', 'category-phone', NULL, 'Smartphones', 40000, 'active', true, true, 'off', '{}'),
  ('cb58d110-0000-4000-8000-000000000235', 'cb58d110-0000-4000-8000-000000000203',
   'Rival phone', 'rival-phone', 'Contoso', 'Smartphones', 45000, 'active', true, true, 'off',
   '{"product_type":"phone"}');

INSERT INTO public.product_variants (id, product_id, merchant_id, attributes, stock_quantity)
VALUES
  ('cb58d110-0000-4000-8000-000000000241', 'cb58d110-0000-4000-8000-000000000231',
   'cb58d110-0000-4000-8000-000000000203', '{"storage_gb":256}', 5),
  ('cb58d110-0000-4000-8000-000000000242', 'cb58d110-0000-4000-8000-000000000232',
   'cb58d110-0000-4000-8000-000000000203', '{"storage_gb":256}', 5),
  ('cb58d110-0000-4000-8000-000000000243', 'cb58d110-0000-4000-8000-000000000233',
   'cb58d110-0000-4000-8000-000000000203', '{"storage_gb":256}', 5),
  ('cb58d110-0000-4000-8000-000000000244', 'cb58d110-0000-4000-8000-000000000234',
   'cb58d110-0000-4000-8000-000000000203', '{"storage_gb":256}', 5),
  ('cb58d110-0000-4000-8000-000000000245', 'cb58d110-0000-4000-8000-000000000235',
   'cb58d110-0000-4000-8000-000000000203', '{"storage_gb":256}', 5);

-- Every variant satisfies one branch's attributes: the hybrid pairs
-- branch-zero identity with branch-one attributes, so only joint
-- per-branch verdicts sink it below the unverified row.
INSERT INTO public.products
  (id, merchant_id, name, slug, brand, category, price, status, has_variants, manage_stock, inventory_tracking_policy, discovery_metadata)
VALUES
  ('cb58d110-0000-4000-8000-000000000261', 'cb58d110-0000-4000-8000-000000000204',
   'Joint phone', 'joint-phone', 'Acme', 'Smartphones', 50000, 'active', true, true, 'off',
   '{"product_type":"phone"}'),
  ('cb58d110-0000-4000-8000-000000000262', 'cb58d110-0000-4000-8000-000000000204',
   'Joint laptop', 'joint-laptop', 'Acme', 'Laptops', 90000, 'active', true, true, 'off',
   '{"product_type":"laptop"}'),
  ('cb58d110-0000-4000-8000-000000000263', 'cb58d110-0000-4000-8000-000000000204',
   'Hybrid phone', 'hybrid-phone', 'Acme', 'Smartphones', 45000, 'active', true, true, 'off',
   '{"product_type":"phone"}'),
  ('cb58d110-0000-4000-8000-000000000264', 'cb58d110-0000-4000-8000-000000000204',
   'Joint untyped', 'joint-untyped', NULL, NULL, 10000, 'active', true, true, 'off', '{}');

INSERT INTO public.product_variants (id, product_id, merchant_id, attributes, stock_quantity)
VALUES
  ('cb58d110-0000-4000-8000-000000000271', 'cb58d110-0000-4000-8000-000000000261',
   'cb58d110-0000-4000-8000-000000000204', '{"storage_gb":256}', 5),
  ('cb58d110-0000-4000-8000-000000000272', 'cb58d110-0000-4000-8000-000000000262',
   'cb58d110-0000-4000-8000-000000000204', '{"color":"Black","storage_gb":128}', 5),
  ('cb58d110-0000-4000-8000-000000000273', 'cb58d110-0000-4000-8000-000000000263',
   'cb58d110-0000-4000-8000-000000000204', '{"color":"Black","storage_gb":128}', 5),
  ('cb58d110-0000-4000-8000-000000000274', 'cb58d110-0000-4000-8000-000000000264',
   'cb58d110-0000-4000-8000-000000000204', '{"storage_gb":256}', 5);

INSERT INTO public.products
  (id, merchant_id, name, slug, brand, category, price, status, has_variants, manage_stock, inventory_tracking_policy, discovery_metadata)
VALUES
  ('cb58d110-0000-4000-8000-000000000281', 'cb58d110-0000-4000-8000-000000000205',
   'Kept phone', 'kept-phone', 'Acme', 'Smartphones', 50000, 'active', true, true, 'off',
   '{"product_type":"phone"}'),
  ('cb58d110-0000-4000-8000-000000000282', 'cb58d110-0000-4000-8000-000000000205',
   'Excluded laptop', 'excluded-laptop', 'Acme', 'Laptops', 90000, 'active', true, true, 'off',
   '{"product_type":"laptop"}'),
  ('cb58d110-0000-4000-8000-000000000283', 'cb58d110-0000-4000-8000-000000000205',
   'Excluded untyped', 'excluded-untyped', NULL, NULL, 10000, 'active', true, true, 'off', '{}');

INSERT INTO public.product_variants (id, product_id, merchant_id, attributes, stock_quantity)
VALUES
  ('cb58d110-0000-4000-8000-000000000291', 'cb58d110-0000-4000-8000-000000000281',
   'cb58d110-0000-4000-8000-000000000205', '{"storage_gb":256}', 5),
  ('cb58d110-0000-4000-8000-000000000292', 'cb58d110-0000-4000-8000-000000000282',
   'cb58d110-0000-4000-8000-000000000205', '{"storage_gb":256}', 5),
  ('cb58d110-0000-4000-8000-000000000293', 'cb58d110-0000-4000-8000-000000000283',
   'cb58d110-0000-4000-8000-000000000205', '{"storage_gb":256}', 5);

-- Clear-tier fixtures live under a fourth merchant: the valid phone splits
-- its attributes (storage on the variant, color in product metadata for the
-- post-hydration matcher), while the laptop carries both on a contradicted
-- identity and the second phone contradicts color on the variant itself.
INSERT INTO public.merchants (id, email, business_name, slug, is_published)
VALUES (
  'cb58d110-0000-4000-8000-000000000206',
  'clear-test@example.test',
  'Clear Test Merchant',
  'clear-test-merchant',
  true
);

INSERT INTO public.products
  (id, merchant_id, name, slug, brand, category, price, status, has_variants, manage_stock, inventory_tracking_policy, discovery_metadata)
VALUES
  ('cb58d110-0000-4000-8000-000000000251', 'cb58d110-0000-4000-8000-000000000206',
   'Clear phone', 'clear-phone', 'Acme', 'Smartphones', 50000, 'active', true, true, 'off',
   '{"product_type":"phone","attributes":{"color":"black"}}'),
  ('cb58d110-0000-4000-8000-000000000252', 'cb58d110-0000-4000-8000-000000000206',
   'Clear laptop', 'clear-laptop', 'Acme', 'Laptops', 90000, 'active', true, true, 'off',
   '{"product_type":"laptop"}'),
  ('cb58d110-0000-4000-8000-000000000253', 'cb58d110-0000-4000-8000-000000000206',
   'Contradicted phone', 'contradicted-phone', 'Acme', 'Smartphones', 45000, 'active', true, true, 'off',
   '{"product_type":"phone"}');

INSERT INTO public.product_variants (id, product_id, merchant_id, attributes, stock_quantity)
VALUES
  ('cb58d110-0000-4000-8000-000000000351', 'cb58d110-0000-4000-8000-000000000251',
   'cb58d110-0000-4000-8000-000000000206', '{"storage_gb":256}', 5),
  ('cb58d110-0000-4000-8000-000000000352', 'cb58d110-0000-4000-8000-000000000252',
   'cb58d110-0000-4000-8000-000000000206', '{"storage_gb":256,"color":"black"}', 5),
  ('cb58d110-0000-4000-8000-000000000353', 'cb58d110-0000-4000-8000-000000000253',
   'cb58d110-0000-4000-8000-000000000206', '{"storage_gb":256,"color":"white"}', 5);

-- Exercise the recall RPC as its public storefront caller, under publication RLS.
SET LOCAL ROLE anon;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'anon', true);

DO $$
DECLARE
  recall_ids uuid[];
BEGIN
  IF current_user <> 'anon' THEN
    RAISE EXCEPTION 'RPC regression must run as the public caller';
  END IF;
  SELECT array_agg(product_id ORDER BY rank) INTO recall_ids
  FROM public.search_product_variant_recall(
    'cb58d110-0000-4000-8000-000000000203',
    '[{"key":"storage_gb","operator":"eq","value":256,"branch":0}]'::jsonb,
    10,
    0,
    '[{"branch":0,"product_type":"phone","brands":["Acme"],"model":"A1","compatible_with":"USB-C dock"}]'::jsonb
  ) WITH ORDINALITY AS ranked(product_id, attributes, rank);
  IF recall_ids IS DISTINCT FROM ARRAY[
    'cb58d110-0000-4000-8000-000000000231'::uuid,
    'cb58d110-0000-4000-8000-000000000233'::uuid,
    'cb58d110-0000-4000-8000-000000000234'::uuid,
    'cb58d110-0000-4000-8000-000000000232'::uuid,
    'cb58d110-0000-4000-8000-000000000235'::uuid
  ] THEN
    RAISE EXCEPTION 'identity-verified products must outrank unverified and contradicted ones, got %', recall_ids;
  END IF;
  SELECT array_agg(product_id ORDER BY rank) INTO recall_ids
  FROM public.search_product_variant_recall(
    'cb58d110-0000-4000-8000-000000000203',
    '[{"key":"storage_gb","operator":"eq","value":256,"branch":0}]'::jsonb,
    10,
    0,
    '[{"branch":0,"product_type":"Smartphones"}]'::jsonb
  ) WITH ORDINALITY AS ranked(product_id, attributes, rank);
  IF recall_ids IS DISTINCT FROM ARRAY[
    'cb58d110-0000-4000-8000-000000000231'::uuid,
    'cb58d110-0000-4000-8000-000000000234'::uuid,
    'cb58d110-0000-4000-8000-000000000235'::uuid,
    'cb58d110-0000-4000-8000-000000000233'::uuid,
    'cb58d110-0000-4000-8000-000000000232'::uuid
  ] THEN
    RAISE EXCEPTION 'raw type aliases must canonicalize and categories must backstop missing types, got %', recall_ids;
  END IF;
  SELECT array_agg(product_id ORDER BY rank) INTO recall_ids
  FROM public.search_product_variant_recall(
    'cb58d110-0000-4000-8000-000000000203',
    '[{"key":"storage_gb","operator":"eq","value":256,"branch":0}]'::jsonb,
    10
  ) WITH ORDINALITY AS ranked(product_id, attributes, rank);
  IF recall_ids IS DISTINCT FROM ARRAY[
    'cb58d110-0000-4000-8000-000000000231'::uuid,
    'cb58d110-0000-4000-8000-000000000232'::uuid,
    'cb58d110-0000-4000-8000-000000000233'::uuid,
    'cb58d110-0000-4000-8000-000000000234'::uuid,
    'cb58d110-0000-4000-8000-000000000235'::uuid
  ] THEN
    RAISE EXCEPTION 'empty identity must leave recall order neutral, got %', recall_ids;
  END IF;
  SELECT array_agg(product_id ORDER BY rank) INTO recall_ids
  FROM public.search_product_variant_recall(
    'cb58d110-0000-4000-8000-000000000203',
    '[{"key":"storage_gb","operator":"eq","value":256,"branch":0}]'::jsonb,
    1,
    0,
    '[{"branch":0,"product_type":"phone"}]'::jsonb,
    '[]'::jsonb,
    NULL,
    'Laptops'
  ) WITH ORDINALITY AS ranked(product_id, attributes, rank);
  IF recall_ids IS DISTINCT FROM ARRAY[
    'cb58d110-0000-4000-8000-000000000232'::uuid
  ] THEN
    RAISE EXCEPTION 'catalog category must narrow before ranking and the cap, got %', recall_ids;
  END IF;
  SELECT array_agg(product_id ORDER BY rank) INTO recall_ids
  FROM public.search_product_variant_recall(
    'cb58d110-0000-4000-8000-000000000203',
    '[{"key":"storage_gb","operator":"eq","value":256,"branch":0}]'::jsonb,
    10,
    0,
    '[{"branch":0,"product_type":"phone"}]'::jsonb,
    '[]'::jsonb,
    'Acme',
    'Smartphones'
  ) WITH ORDINALITY AS ranked(product_id, attributes, rank);
  IF recall_ids IS DISTINCT FROM ARRAY[
    'cb58d110-0000-4000-8000-000000000231'::uuid
  ] THEN
    RAISE EXCEPTION 'catalog brand and category must intersect before the cap, got %', recall_ids;
  END IF;
  SELECT array_agg(product_id ORDER BY rank) INTO recall_ids
  FROM public.search_product_variant_recall(
    'cb58d110-0000-4000-8000-000000000204',
    '[{"key":"storage_gb","operator":"eq","value":256,"branch":0},{"key":"color","operator":"eq","value":"Black","branch":1}]'::jsonb,
    10,
    0,
    '[{"branch":0,"product_type":"phone"},{"branch":1,"product_type":"laptop"}]'::jsonb
  ) WITH ORDINALITY AS ranked(product_id, attributes, rank);
  IF recall_ids IS DISTINCT FROM ARRAY[
    'cb58d110-0000-4000-8000-000000000261'::uuid,
    'cb58d110-0000-4000-8000-000000000262'::uuid,
    'cb58d110-0000-4000-8000-000000000264'::uuid,
    'cb58d110-0000-4000-8000-000000000263'::uuid
  ] THEN
    RAISE EXCEPTION 'cross-branch hybrids must sink below valid and unverified products, got %', recall_ids;
  END IF;
  SELECT array_agg(product_id ORDER BY rank) INTO recall_ids
  FROM public.search_product_variant_recall(
    'cb58d110-0000-4000-8000-000000000205',
    '[{"key":"storage_gb","operator":"eq","value":256,"branch":0}]'::jsonb,
    10,
    0,
    '[{"branch":0,"product_type":"phone"}]'::jsonb,
    '["laptop"]'::jsonb
  ) WITH ORDINALITY AS ranked(product_id, attributes, rank);
  IF recall_ids IS DISTINCT FROM ARRAY[
    'cb58d110-0000-4000-8000-000000000281'::uuid,
    'cb58d110-0000-4000-8000-000000000283'::uuid,
    'cb58d110-0000-4000-8000-000000000282'::uuid
  ] THEN
    RAISE EXCEPTION 'verified-excluded products must sink below every non-excluded row, got %', recall_ids;
  END IF;
  SELECT array_agg(product_id ORDER BY rank) INTO recall_ids
  FROM public.search_product_variant_recall(
    'cb58d110-0000-4000-8000-000000000206',
    '[{"key":"storage_gb","operator":"eq","value":256,"branch":0},{"key":"color","operator":"eq","value":"black","branch":0}]'::jsonb,
    10,
    0,
    '[{"branch":0,"product_type":"phone"}]'::jsonb
  ) WITH ORDINALITY AS ranked(product_id, attributes, rank);
  IF recall_ids IS DISTINCT FROM ARRAY[
    'cb58d110-0000-4000-8000-000000000251'::uuid,
    'cb58d110-0000-4000-8000-000000000252'::uuid,
    'cb58d110-0000-4000-8000-000000000253'::uuid
  ] THEN
    RAISE EXCEPTION 'missing variant attributes must stay clear while contradictions sink, got %', recall_ids;
  END IF;
END;
$$;
ROLLBACK;
