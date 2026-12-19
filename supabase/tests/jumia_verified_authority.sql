BEGIN;
DO $test$
DECLARE principal text; helper text;
BEGIN
  FOREACH principal IN ARRAY ARRAY['anon','authenticated','service_role','authenticator',
    'jumia_preflight_worker','jumia_preflight_proof_writer','jumia_preflight_credential_reader'] LOOP
    FOREACH helper IN ARRAY ARRAY['jumia_pf.expected_handoff(uuid)','jumia_pf.handoff_matches(uuid)',
      'jumia_pf.family_matches(uuid,uuid)'] LOOP
      ASSERT NOT has_function_privilege(principal,helper,'EXECUTE'),principal||' cannot invoke '||helper;
    END LOOP;
  END LOOP;
  ASSERT NOT jumia_pf.handoff_matches(gen_random_uuid()),'unknown batch is not verified';
  ASSERT NOT jumia_pf.family_matches(gen_random_uuid(),NULL),'missing family is not standalone';
END $test$;
ROLLBACK;
