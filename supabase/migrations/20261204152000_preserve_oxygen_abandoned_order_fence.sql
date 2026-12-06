-- Restore the Oxygen workflow exclusion after the partner credit cleanup
-- migration. Patch the installed function so both exclusions and its grants
-- survive without another copy of the cleanup implementation.
DO $$
DECLARE
  definition text;
  needle constant text := $needle$      AND NOT EXISTS (
        SELECT 1
        FROM public.reconciliation_review rr$needle$;
BEGIN
  definition := pg_catalog.pg_get_functiondef(
    'public.mark_abandoned_orders(integer)'::regprocedure
  );
  IF strpos(definition, 'FROM public.oxygen_workflows ow WHERE ow.order_id=o.id') > 0 THEN
    RETURN;
  END IF;
  IF strpos(definition, needle) = 0 THEN
    RAISE EXCEPTION 'Unexpected abandoned-order cleanup definition';
  END IF;
  EXECUTE replace(definition, needle, $replacement$      AND NOT EXISTS (
        SELECT 1 FROM public.oxygen_workflows ow WHERE ow.order_id=o.id
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.reconciliation_review rr$replacement$);
END;
$$;
