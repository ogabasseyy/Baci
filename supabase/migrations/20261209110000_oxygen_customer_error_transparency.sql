-- Persist bounded, redacted customer-facing failure explanations separately
-- from legacy provider state so older clients and workers stay isolated.
ALTER TABLE oxygen_private.provider_states
  ADD COLUMN eligibility_failure_explanation text
  CHECK (
    eligibility_failure_explanation IS NULL
    OR (
      pg_catalog.char_length(eligibility_failure_explanation) BETWEEN 1 AND 300
      AND pg_catalog.btrim(eligibility_failure_explanation) <> ''
      AND eligibility_failure_explanation !~ '[[:cntrl:]]'
    )
  );

DO $migration$
DECLARE
  definition text;
  projection constant text := '''eligibilityStatus'',''eligibilityFailureReason'',''eligibilityProgress'',''eligibleAmount''';
  read_marker constant text := $read$
 IF p_operation='status' AND p_payload->'includeEligibilityProgress'='true'::jsonb
    AND v_state->>'eligibilityStatus'='pending' AND NOT (v_state ? 'eligible') THEN
  v_state:=v_state || jsonb_strip_nulls(jsonb_build_object('eligibilityProgress',
   (SELECT eligibility_progress FROM oxygen_private.provider_states WHERE workflow_id=w.id)));
 END IF;$read$;
  state_marker constant text := $state$(p_payload->'state')-ARRAY['eligibilityFailureReason','eligibilityProgress']$state$;
  write_marker constant text := $write$
  IF c.command->>'action'='refresh_eligibility'
     OR p_payload->'state'->>'eligibilityStatus' IS DISTINCT FROM 'pending' THEN
    UPDATE oxygen_private.provider_states SET eligibility_progress=
     CASE WHEN c.command->>'action'='refresh_eligibility' THEN p_payload->'state'->>'eligibilityProgress' END
    WHERE workflow_id=w.id;
  END IF;$write$;
BEGIN
  definition := pg_catalog.pg_get_functiondef('oxygen_private.runtime(text,uuid,jsonb)'::regprocedure);
  IF length(definition) - length(replace(definition, projection, '')) <> length(projection)
     OR length(definition) - length(replace(definition, read_marker, '')) <> length(read_marker)
     OR length(definition) - length(replace(definition, state_marker, '')) <> length(state_marker)
     OR length(definition) - length(replace(definition, write_marker, '')) <> length(write_marker) THEN
    RAISE EXCEPTION 'Unexpected Oxygen runtime definition';
  END IF;

  definition := replace(definition, projection,
    '''eligibilityStatus'',''eligibilityFailureReason'',''eligibilityFailureExplanation'',''eligibilityProgress'',''eligibleAmount''');

  definition := replace(definition, read_marker, read_marker || $read_add$
 IF p_operation='status' AND p_payload->'includeEligibilityFailureExplanation'='true'::jsonb
    AND v_state->>'eligibilityStatus'='failed' AND NOT (v_state ? 'eligible') THEN
  v_state:=v_state || jsonb_strip_nulls(jsonb_build_object('eligibilityFailureExplanation',
   (SELECT eligibility_failure_explanation FROM oxygen_private.provider_states WHERE workflow_id=w.id)));
 END IF;$read_add$);

  definition := replace(
    definition,
    state_marker,
    $state$(p_payload->'state')-ARRAY['eligibilityFailureReason','eligibilityFailureExplanation','eligibilityProgress']$state$
  );

  definition := replace(definition, write_marker, write_marker || $write_add$
  IF p_payload->'state' ? 'eligibilityFailureExplanation' AND (
    c.command->>'action' IS DISTINCT FROM 'refresh_eligibility'
    OR jsonb_typeof(p_payload->'state'->'eligibilityFailureExplanation') IS DISTINCT FROM 'string'
    OR p_payload->'state'->>'eligibilityStatus' IS DISTINCT FROM 'failed'
    OR p_payload->'state' ? 'eligible'
    OR pg_catalog.char_length(p_payload->'state'->>'eligibilityFailureExplanation') NOT BETWEEN 1 AND 300
    OR pg_catalog.btrim(p_payload->'state'->>'eligibilityFailureExplanation') = ''
    OR (p_payload->'state'->>'eligibilityFailureExplanation') ~ '[[:cntrl:]]'
  ) THEN
    RAISE EXCEPTION 'Invalid eligibility failure explanation' USING ERRCODE='22023';
  END IF;
  IF c.command->>'action'='refresh_eligibility'
     OR p_payload->'state'->>'eligibilityStatus' IS DISTINCT FROM 'failed'
     OR p_payload->'state' ? 'eligible' THEN
    UPDATE oxygen_private.provider_states SET eligibility_failure_explanation=
     CASE
       WHEN c.command->>'action'='refresh_eligibility'
        AND p_payload->'state'->>'eligibilityStatus'='failed'
        AND NOT (p_payload->'state' ? 'eligible')
       THEN p_payload->'state'->>'eligibilityFailureExplanation'
     END
    WHERE workflow_id=w.id;
  END IF;$write_add$);

  EXECUTE definition;
END $migration$;
