-- A reviewed stock withdrawal on a source-on-demand pilot holds until the listing
-- is retired. Counted stock and an equivalent-source remap must not relist it.
SAVEPOINT withdrawal_hold;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claim.sub" = '10000000-0000-4000-8000-000000000002';
DO $$
DECLARE target uuid := '30000000-0000-4000-8000-000000000003';
BEGIN
  PERFORM set_config('fixture.hold_approval', public.approve_brilstash_stock_withdrawal(
    target, (public.inspect_brilstash_installation(target)->>'catalogueRevision')::bigint,
    'paged-3', 'Sourcing stopped'
  )::text, true);
END $$;
RESET ROLE;
UPDATE public.products SET manage_stock = true WHERE slug = 'paged-3';
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claim.sub" = '10000000-0000-4000-8000-000000000003';
DO $$
DECLARE target uuid := '30000000-0000-4000-8000-000000000003';
DECLARE read_result jsonb := public.load_brilstash_catalogue_sources(target);
DECLARE source_time timestamptz := LEAST((read_result->>'sourceReadAt')::timestamptz,
  ((statement_timestamp() AT TIME ZONE 'Africa/Lagos')::date + time '22:00') AT TIME ZONE 'Africa/Lagos');
DECLARE payload jsonb := jsonb_set(
  current_setting('fixture.paged_input')::jsonb->'payload', '{2,stock_quantity}', '0');
DECLARE held jsonb;
BEGIN
  SELECT item->'inventory' INTO held FROM jsonb_array_elements(read_result->'rows') item
  WHERE item->>'externalId' = 'paged-3';
  IF held->>'kind' IS DISTINCT FROM 'withdrawn' OR held->>'units' IS DISTINCT FROM '0'
    OR held->>'approvalId' IS DISTINCT FROM current_setting('fixture.hold_approval')
  THEN RAISE EXCEPTION 'turning on stock counting relisted a withdrawn pilot listing: %', held; END IF;
  PERFORM set_config('fixture.hold_digest', fixture.brilstash_digest(payload), true);
  PERFORM public.stage_brilstash_catalogue_snapshot(
    target, '71000000-0000-4000-8000-000000000093', (read_result->>'catalogueRevision')::bigint,
    (read_result->>'expectedActiveGenerationId')::uuid, source_time,
    read_result->'rows', payload, current_setting('fixture.hold_digest')
  );
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claim.sub" = '10000000-0000-4000-8000-000000000002';
SELECT public.approve_brilstash_candidate(
  '30000000-0000-4000-8000-000000000003', '71000000-0000-4000-8000-000000000093',
  current_setting('fixture.hold_digest')
);
SELECT set_config('fixture.hold_closure', public.close_brilstash_admission(
  '30000000-0000-4000-8000-000000000003', '71000000-0000-4000-8000-000000000093',
  (statement_timestamp() AT TIME ZONE 'Africa/Lagos')::date
)::text, true);
RESET ROLE;
UPDATE private.brilstash_drains SET closure_xid = ((pg_current_xact_id()::text::bigint - 1)::text)::xid8
WHERE outcome IS NULL;
SET LOCAL ROLE authenticated;
SELECT public.observe_brilstash_closure(
  '30000000-0000-4000-8000-000000000003', current_setting('fixture.hold_closure')::bigint
);
RESET ROLE;
CREATE OR REPLACE FUNCTION private.brilstash_clock()
RETURNS timestamptz LANGUAGE sql VOLATILE SET search_path = '' AS $$
  SELECT ((statement_timestamp() AT TIME ZONE 'Africa/Lagos')::date + time '22:40:00') AT TIME ZONE 'Africa/Lagos'
$$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE target uuid := '30000000-0000-4000-8000-000000000003';
DECLARE closure bigint := current_setting('fixture.hold_closure')::bigint;
BEGIN
  PERFORM public.record_brilstash_drain_evidence(target, closure, 'committed', 'Fixture prior job settled');
  PERFORM public.promote_brilstash_snapshot(target, '71000000-0000-4000-8000-000000000093',
    (statement_timestamp() AT TIME ZONE 'Africa/Lagos')::date, closure);
END $$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $$
DECLARE result jsonb := fixture.read_brilstash_page(repeat('p', 43), 1, 100, 250000);
BEGIN
  IF result->>'status' IS DISTINCT FROM 'ok'
    OR result->'products'->2->>'external_id' IS DISTINCT FROM 'paged-3'
    OR result->'products'->2->>'stock_quantity' IS DISTINCT FROM '0'
  THEN RAISE EXCEPTION 'held withdrawal was not served at zero stock: %', result; END IF;
END $$;
RESET ROLE;

-- The approval now reaches the listing only through the promoted manifest. A
-- remap to a counted replacement source must still leave it off sale.
INSERT INTO public.products (
  id, merchant_id, status, name, slug, category_id, condition, price, images,
  has_variants, has_condition_offers, stock_quantity, stock, manage_stock, inventory_tracking_policy
)
SELECT '41000000-0000-4000-8000-000000000093', merchant_id, status, name, 'paged-3-replacement',
  category_id, condition, price, images, false, false, 5, 5, true, 'off'
FROM public.products WHERE slug = 'paged-3';
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claim.sub" = '10000000-0000-4000-8000-000000000002';
DO $$
DECLARE target uuid := '30000000-0000-4000-8000-000000000003';
BEGIN
  PERFORM public.remap_brilstash_listing(
    target, (public.inspect_brilstash_installation(target)->>'catalogueRevision')::bigint,
    'paged-3', 'product', '41000000-0000-4000-8000-000000000093',
    '41000000-0000-4000-8000-000000000093', '{"condition":"new"}'::jsonb, 'Equivalent replacement'
  );
END $$;
RESET ROLE;
DO $$
DECLARE held jsonb;
BEGIN
  SELECT item->'inventory' INTO held FROM private.brilstash_source_rows(
    '30000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001'
  ) item WHERE item->>'externalId' = 'paged-3';
  IF held->>'kind' IS DISTINCT FROM 'withdrawn'
    OR held->>'approvalId' IS DISTINCT FROM current_setting('fixture.hold_approval')
  THEN RAISE EXCEPTION 'a counted replacement source relisted a withdrawn pilot listing: %', held; END IF;
END $$;

-- The documented way back: retire the listing and approve the source afresh.
SET LOCAL ROLE authenticated;
DO $$
DECLARE target uuid := '30000000-0000-4000-8000-000000000003';
DECLARE fresh jsonb;
BEGIN
  PERFORM public.retire_brilstash_listing(
    target, (public.inspect_brilstash_installation(target)->>'catalogueRevision')::bigint, 'paged-3');
  fresh := public.approve_brilstash_listing_facts(
    target, (public.inspect_brilstash_installation(target)->>'catalogueRevision')::bigint,
    'product', '41000000-0000-4000-8000-000000000093', '41000000-0000-4000-8000-000000000093', 3,
    '{"condition":"new"}'::jsonb, 'Fixture specification', 'Phone only', '30 days', 'Listed afresh'
  );
  PERFORM set_config('fixture.hold_fresh_id', fresh->>'externalId', true);
END $$;
RESET ROLE;
DO $$
DECLARE relisted jsonb;
BEGIN
  SELECT item->'inventory' INTO relisted FROM private.brilstash_source_rows(
    '30000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001'
  ) item WHERE item->>'externalId' = current_setting('fixture.hold_fresh_id');
  IF current_setting('fixture.hold_fresh_id') = 'paged-3'
    OR relisted->>'kind' IS DISTINCT FROM 'quantity' OR relisted->>'units' IS DISTINCT FROM '5'
  THEN RAISE EXCEPTION 'a fresh listing did not return the source to sale: %', relisted; END IF;
END $$;
ROLLBACK TO SAVEPOINT withdrawal_hold;
RELEASE SAVEPOINT withdrawal_hold;
