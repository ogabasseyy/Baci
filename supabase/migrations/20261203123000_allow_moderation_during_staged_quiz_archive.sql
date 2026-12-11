BEGIN;

-- The quiz event status CHECK has no finalizing state. Migration 121700
-- keeps staged v2 archives in their existing scheduled/active state and
-- records staging in the award/outcome receipt. If a future lifecycle stores
-- finalizing, still require that exact preactivation receipt.
DO $migration$
DECLARE
  definition text := pg_get_functiondef(
    'private.block_quiz_manifest_attempt_v3(uuid,text,uuid,uuid,text)'::regprocedure
  );
  old_phase text := $old$OR (e.status IN ('scheduled', 'active') AND e.ends_at IS NOT NULL AND e.ends_at <= clock_timestamp())$old$;
  stage_phase text := $new$OR (
        e.ends_at IS NOT NULL AND e.ends_at <= clock_timestamp()
        AND (
          e.status IN ('scheduled', 'active')
          OR (e.status = 'finalizing' AND EXISTS (
            SELECT 1 FROM private.quiz_edge_award_receipts receipt
            WHERE receipt.event_id = e.id AND receipt.publication_version = p_publication_version
              AND receipt.activated_at IS NULL
          ))
        )
      )$new$;
BEGIN
  IF strpos(definition, old_phase) = 0 THEN
    RAISE EXCEPTION 'unexpected manifest moderation staging gate';
  END IF;
  EXECUTE replace(definition, old_phase, stage_phase);
END;
$migration$;

COMMIT;
