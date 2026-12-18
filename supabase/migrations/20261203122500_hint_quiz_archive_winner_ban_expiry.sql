BEGIN;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.activate_quiz_edge_archive_v3(uuid,text)'::regprocedure);
  declaration text := 'winner_customer_id uuid;';
  lock_authority text := $old$PERFORM 1 FROM auth.users u JOIN public.customers c ON c.user_id = u.id
    WHERE c.id = winner_customer_id FOR SHARE OF u;$old$;
  read_authority text := $new$SELECT u.banned_until INTO winner_banned_until
    FROM auth.users u JOIN public.customers c ON c.user_id = u.id
    WHERE c.id = winner_customer_id FOR SHARE OF u;$new$;
  blocked_reason text := $old$'archiveBlockedReason', 'winner_ineligible'
      );$old$;
  blocked_with_retry text := $new$'archiveBlockedReason', 'winner_ineligible'
      ) || CASE WHEN isfinite(winner_banned_until) AND winner_banned_until > statement_timestamp()
        THEN jsonb_build_object('archiveRetryAfterMs', ceil(extract(epoch FROM winner_banned_until) * 1000)::bigint)
        ELSE '{}'::jsonb
      END;$new$;
BEGIN
  IF strpos(definition, declaration) = 0 OR strpos(definition, lock_authority) = 0
    OR strpos(definition, blocked_reason) = 0 THEN
    RAISE EXCEPTION 'unexpected archive winner moderation recheck';
  END IF;
  definition := replace(definition, declaration, declaration || E'\n  winner_banned_until timestamptz;');
  EXECUTE replace(replace(definition, lock_authority, read_authority), blocked_reason, blocked_with_retry);
END;
$migration$;

COMMIT;
