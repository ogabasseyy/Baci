-- Age only the disposable fixture. Production generations remain immutable.
SAVEPOINT aged_page;
ALTER TABLE private.brilstash_generations DISABLE TRIGGER protect_brilstash_generation;
UPDATE private.brilstash_generations SET source_read_at = statement_timestamp() - interval '3 days'
WHERE id = '71000000-0000-4000-8000-000000000003';
ALTER TABLE private.brilstash_generations ENABLE TRIGGER protect_brilstash_generation;
\if :brilstash_on_demand
SET LOCAL ROLE anon;
DO $$
DECLARE result jsonb := fixture.read_brilstash_page(repeat('p',43),1,100,250000);
BEGIN
  IF result->>'status' IS DISTINCT FROM 'ok' OR result->'products' IS DISTINCT FROM
    current_setting('fixture.paged_input')::jsonb->'payload'
  THEN RAISE EXCEPTION 'unchanged on-demand page did not refresh'; END IF;
END $$;
RESET ROLE;
UPDATE public.products SET price = price + 1 WHERE slug = 'paged-1';
DO $$
BEGIN
  IF fixture.read_brilstash_page(repeat('p',43),1,100,250000)->>'status' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'aged page accepted a price change'; END IF;
END $$;
\else
DO $$
BEGIN
  IF fixture.read_brilstash_page(repeat('p',43),1,3,0)->>'status' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'aged paginated page served'; END IF;
END $$;
\endif
ROLLBACK TO aged_page;
RELEASE SAVEPOINT aged_page;
