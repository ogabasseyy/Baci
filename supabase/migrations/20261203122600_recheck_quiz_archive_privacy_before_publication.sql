BEGIN;

DO $migration$
DECLARE
  definition text := pg_get_functiondef(
    'public.seal_quiz_archive_activation_privacy_v3(uuid,text,integer)'::regprocedure
  );
  old_gate text := $old$  IF pin.sealed_at IS NOT NULL THEN
    RETURN jsonb_build_object('sealed', true, 'revision', pin.revision);
  END IF;

  -- Capture a bounded additive delta from one MVCC view of all sources.
  -- The first zero-addition view is the publication cutoff. The persisted
  -- seal makes retries stable even if source restrictions change afterward.$old$;
  recheck text := $new$  -- A prior positive seal may have lost its reply before the Worker wrote
  -- its publication marker. Recheck all authorities on every current revision.$new$;
  old_timestamp text := 'sealed_at = CASE WHEN NOT EXISTS (SELECT 1 FROM additions) THEN clock_timestamp() END';
  preserve_timestamp text := $new$sealed_at = CASE WHEN NOT EXISTS (SELECT 1 FROM additions)
        THEN coalesce(snapshot.sealed_at, clock_timestamp()) END$new$;
BEGIN
  IF strpos(definition, old_gate) = 0 OR strpos(definition, old_timestamp) = 0 THEN
    RAISE EXCEPTION 'unexpected archive activation privacy seal definition';
  END IF;
  EXECUTE replace(replace(definition, old_gate, recheck), old_timestamp, preserve_timestamp);
END;
$migration$;

COMMIT;
