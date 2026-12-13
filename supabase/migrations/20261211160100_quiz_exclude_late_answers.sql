-- PostgreSQL records an explicit late answer with a hash even when no
-- timeout was synthesized. Match the Worker eligibility rule in both paths.
DO $migration$
DECLARE
  target regprocedure;
  definition text;
  anchor text := $match$answer.answer_payload->>'timeout' IS DISTINCT FROM 'true'$match$;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'private.refresh_quiz_live_standing_v2()'::regprocedure,
    'private.quiz_ranked_candidates_v2(uuid)'::regprocedure
  ] LOOP
    definition := pg_catalog.pg_get_functiondef(target);
    IF pg_catalog.strpos(definition, anchor) = 0 THEN
      RAISE EXCEPTION 'Missing quiz participation guard in %', target;
    END IF;
    EXECUTE pg_catalog.replace(definition, anchor, anchor ||
      $guard$
          AND answer.answer_payload->>'late' IS DISTINCT FROM 'true'$guard$);
  END LOOP;
END;
$migration$;
