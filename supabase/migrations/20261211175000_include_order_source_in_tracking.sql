-- Carry the persisted source through the existing proof-bound tracking RPC
-- so customer-facing analytics can distinguish storefront and offline orders.
DO $migration$
DECLARE
  v_def text := pg_catalog.pg_get_functiondef(
    'public.get_order_tracking(text,uuid,text,text,text)'::regprocedure
  );
  v_return constant text := 'external_source text, import_job_id uuid';
  v_select constant text := E'\n    o.external_source,\n    o.import_job_id,';
BEGIN
  IF (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_return, ''))) <> pg_catalog.length(v_return)
     OR (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_select, ''))) <> pg_catalog.length(v_select)
  THEN
    RAISE EXCEPTION 'Unexpected get_order_tracking projection; order source was not added';
  END IF;

  v_def := pg_catalog.replace(v_def, v_return, 'source text, ' || v_return);
  v_def := pg_catalog.replace(v_def, v_select, E'\n    o.source::text,' || v_select);

  DROP FUNCTION public.get_order_tracking(text, uuid, text, text, text);
  EXECUTE v_def;

  ALTER FUNCTION public.get_order_tracking(text, uuid, text, text, text) OWNER TO postgres;
  REVOKE ALL ON FUNCTION public.get_order_tracking(text, uuid, text, text, text)
    FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.get_order_tracking(text, uuid, text, text, text)
    TO anon, authenticated, service_role;
END;
$migration$;
