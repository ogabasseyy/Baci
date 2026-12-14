-- Maintenance can issue a temporary read for this approval. API roles cannot.
INSERT INTO private.brilstash_internal_verifications (installation_id, approval_id, token_hash)
SELECT installation_id, id, sha256(convert_to('brilstash:verify:v1:verify_' || repeat('b', 64), 'UTF8'))
FROM private.brilstash_candidate_approvals WHERE candidate_id = '71000000-0000-4000-8000-000000000003';

SELECT set_config('fixture.verification_id', id::text, true)
FROM private.brilstash_internal_verifications WHERE installation_id = '30000000-0000-4000-8000-000000000003';
DO $$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon','authenticated','service_role','baci_brilstash_reader'] LOOP
    IF has_table_privilege(api_role, 'private.brilstash_internal_verifications', 'SELECT, INSERT, UPDATE, DELETE')
    THEN RAISE EXCEPTION 'verification table exposed to %', api_role; END IF;
  END LOOP;
END $$;
SET LOCAL ROLE anon;
DO $$
DECLARE token text := 'verify_' || repeat('b', 64);
DECLARE page jsonb := fixture.read_brilstash_page(token, 1, 100, 250000);
BEGIN
  IF page->>'status' IS DISTINCT FROM 'ok' OR page->>'totalCount' IS DISTINCT FROM '7'
    OR page->>'totalPages' IS DISTINCT FROM '1'
    OR page->>'generationId' IS DISTINCT FROM '71000000-0000-4000-8000-000000000003'
    OR page->>'payloadDigest' IS DISTINCT FROM current_setting('fixture.paged_digest')
    OR page->>'credentialId' IS DISTINCT FROM current_setting('fixture.verification_id')
    OR page->'products' IS DISTINCT FROM current_setting('fixture.paged_input')::jsonb->'payload'
  THEN RAISE EXCEPTION 'internal verification did not serve the exact approved snapshot'; END IF;
  IF fixture.read_brilstash_page(token, 1, 100, 250000, repeat('x',43))->>'status' IS DISTINCT FROM 'ingress_unavailable'
    OR fixture.read_brilstash_page(token, 1, 7, 250000)->>'status' IS DISTINCT FROM 'unauthorized'
    OR fixture.read_brilstash_page(token, 1, 100, 0)->>'status' IS DISTINCT FROM 'unauthorized'
    OR fixture.read_brilstash_page(token, 2, 100, 250000)->>'status' IS DISTINCT FROM 'unauthorized'
    OR fixture.read_brilstash_page('verify_' || repeat('a',64), 1, 100, 250000)->>'status' IS DISTINCT FROM 'unauthorized'
  THEN RAISE EXCEPTION 'unscoped verification'; END IF;
END $$;
RESET ROLE;
SAVEPOINT verification_drift;
UPDATE public.products SET slug = 'changed' WHERE slug = 'paged-1';
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('b',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'stale product served'; END IF;
END $$;
ROLLBACK TO verification_drift;
UPDATE private.brilstash_internal_verifications SET issued_at = statement_timestamp() - interval '2 minutes';
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('b',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'expired verification served'; END IF;
END $$;
INSERT INTO private.brilstash_internal_verifications (installation_id, approval_id, token_hash)
SELECT installation_id, id, sha256(convert_to('brilstash:verify:v1:verify_' || repeat('e', 64), 'UTF8'))
FROM private.brilstash_candidate_approvals WHERE candidate_id = '71000000-0000-4000-8000-000000000003';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM private.brilstash_internal_verifications
    WHERE issued_at <= statement_timestamp() - interval '2 minutes')
  THEN RAISE EXCEPTION 'expired verification retained on issuance'; END IF;
END $$;
ROLLBACK TO verification_drift;
DELETE FROM private.brilstash_internal_verifications;
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('b',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'revoked verification served'; END IF;
END $$;
RELEASE SAVEPOINT verification_drift;

-- Use a different grant to isolate the credential and activation checks.
INSERT INTO private.brilstash_internal_verifications (installation_id, approval_id, token_hash)
SELECT installation_id, id, sha256(convert_to('brilstash:verify:v1:verify_' || repeat('c', 64), 'UTF8'))
FROM private.brilstash_candidate_approvals WHERE candidate_id = '71000000-0000-4000-8000-000000000003';

SAVEPOINT policy_change;
DO $$
BEGIN
  INSERT INTO private.brilstash_internal_verifications (installation_id, approval_id, token_hash)
  SELECT installation_id, approval_id, sha256(convert_to(repeat('x', 64), 'UTF8'))
  FROM private.brilstash_internal_verifications;
  RAISE EXCEPTION 'duplicate live grant admitted';
EXCEPTION WHEN unique_violation THEN NULL;
END $$;

ALTER TABLE private.brilstash_installations DISABLE TRIGGER protect_brilstash_installation;
UPDATE private.brilstash_installations SET admission = 'closed'
WHERE id = '30000000-0000-4000-8000-000000000003';
ALTER TABLE private.brilstash_installations ENABLE TRIGGER protect_brilstash_installation;
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('c',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'ignored admission drift'; END IF;
END $$;
ROLLBACK TO policy_change;
ALTER TABLE private.brilstash_installations DISABLE TRIGGER protect_brilstash_installation;
UPDATE private.brilstash_installations SET active_generation_id = '71000000-0000-4000-8000-000000000003'
WHERE id = '30000000-0000-4000-8000-000000000003';
ALTER TABLE private.brilstash_installations ENABLE TRIGGER protect_brilstash_installation;
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('c',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'ignored active_generation_id drift'; END IF;
END $$;
ROLLBACK TO policy_change;
ALTER TABLE private.brilstash_installations DISABLE TRIGGER protect_brilstash_installation;
UPDATE private.brilstash_installations SET activated_at = statement_timestamp()
WHERE id = '30000000-0000-4000-8000-000000000003';
ALTER TABLE private.brilstash_installations ENABLE TRIGGER protect_brilstash_installation;
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('c',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'ignored activated_at drift'; END IF;
END $$;
ROLLBACK TO policy_change;
-- Isolate the pointer check from the credential check in this savepoint.
ALTER TABLE private.brilstash_installations DROP CONSTRAINT brilstash_intended_credential_fk;
ALTER TABLE private.brilstash_installations DISABLE TRIGGER protect_brilstash_installation;
UPDATE private.brilstash_installations SET intended_credential_id = gen_random_uuid()
WHERE id = '30000000-0000-4000-8000-000000000003';
ALTER TABLE private.brilstash_installations ENABLE TRIGGER protect_brilstash_installation;
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('c',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'ignored intended_credential_id drift'; END IF;
END $$;
ROLLBACK TO policy_change;
ALTER TABLE private.brilstash_installations DISABLE TRIGGER protect_brilstash_installation;
UPDATE private.brilstash_installations SET catalogue_revision = catalogue_revision + 1
WHERE id = '30000000-0000-4000-8000-000000000003';
ALTER TABLE private.brilstash_installations ENABLE TRIGGER protect_brilstash_installation;
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('c',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'ignored catalogue_revision drift'; END IF;
END $$;
ROLLBACK TO policy_change;
ALTER TABLE private.brilstash_installations DISABLE TRIGGER protect_brilstash_installation;
UPDATE private.brilstash_installations SET single_page_only = false
WHERE id = '30000000-0000-4000-8000-000000000003';
ALTER TABLE private.brilstash_installations ENABLE TRIGGER protect_brilstash_installation;
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('c',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'ignored single_page_only drift'; END IF;
END $$;
ROLLBACK TO policy_change;
ALTER TABLE private.brilstash_installations DISABLE TRIGGER protect_brilstash_installation;
UPDATE private.brilstash_installations SET source_on_demand = false
WHERE id = '30000000-0000-4000-8000-000000000003';
ALTER TABLE private.brilstash_installations ENABLE TRIGGER protect_brilstash_installation;
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('c',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'ignored source_on_demand drift'; END IF;
END $$;
ROLLBACK TO policy_change;
ALTER TABLE private.brilstash_generations DISABLE TRIGGER protect_brilstash_generation;
UPDATE private.brilstash_generations SET payload_digest = repeat('f',64)
WHERE id = '71000000-0000-4000-8000-000000000003';
ALTER TABLE private.brilstash_generations ENABLE TRIGGER protect_brilstash_generation;
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('c',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'ignored payload_digest drift'; END IF;
END $$;
ROLLBACK TO policy_change;
UPDATE private.brilstash_drain_policies SET protected_until = statement_timestamp() + interval '27 hours'
WHERE installation_id = '30000000-0000-4000-8000-000000000003';
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('c',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'verification ignored protected horizon'; END IF;
END $$;
ROLLBACK TO policy_change;
DELETE FROM private.brilstash_drain_policies WHERE installation_id = '30000000-0000-4000-8000-000000000003';
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('c',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'verification required a partner drain policy'; END IF;
END $$;
ROLLBACK TO policy_change;
-- Simulate an old binding and obsolete facts without changing any wire fields.
ALTER TABLE private.brilstash_generations DISABLE TRIGGER protect_brilstash_generation;
DO $$
DECLARE original jsonb;
DECLARE field text;
BEGIN
  SELECT source_manifest INTO STRICT original FROM private.brilstash_generations
  WHERE id = '71000000-0000-4000-8000-000000000003';
  FOREACH field IN ARRAY ARRAY['sourceId', 'factsRevision', 'parentProductId', 'sourceKind', 'reviewedIdentity'] LOOP
    UPDATE private.brilstash_generations SET source_manifest = jsonb_set(original, ARRAY['0', field], '"changed"')
    WHERE id = '71000000-0000-4000-8000-000000000003';
    IF fixture.read_brilstash_page('verify_' || repeat('c',64), 1, 100, 250000)->>'status'
      IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'ignored frozen % drift', field; END IF;
  END LOOP;
END $$;
ROLLBACK TO policy_change;
-- A replacement cannot be used to verify a first activation.
ALTER TABLE private.brilstash_generations DISABLE TRIGGER protect_brilstash_generation;
UPDATE private.brilstash_generations SET expected_active_generation_id = id
WHERE id = '71000000-0000-4000-8000-000000000003';
ALTER TABLE private.brilstash_generations ENABLE TRIGGER protect_brilstash_generation;
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('c',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'replacement candidate served'; END IF;
END $$;
ROLLBACK TO policy_change;
-- Age the immutable fixture in a rolled-back savepoint only.
ALTER TABLE private.brilstash_generations DISABLE TRIGGER protect_brilstash_generation;
UPDATE private.brilstash_generations SET source_read_at = statement_timestamp() - interval '26 hours'
WHERE id = '71000000-0000-4000-8000-000000000003';
ALTER TABLE private.brilstash_generations ENABLE TRIGGER protect_brilstash_generation;
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('c',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'expired snapshot served'; END IF;
END $$;
ROLLBACK TO policy_change;
INSERT INTO private.brilstash_credentials(installation_id, bearer_digest)
VALUES ('30000000-0000-4000-8000-000000000003', sha256(convert_to('verify_' || repeat('d',64), 'UTF8')));
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('c',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'verification allowed alongside credentials'; END IF;
  IF fixture.read_brilstash_page('verify_' || repeat('d',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unavailable' THEN RAISE EXCEPTION 'partner credential shadowed'; END IF;
END $$;
ROLLBACK TO policy_change;
-- Simulate a revocation after the initial lookup during validation.
CREATE OR REPLACE FUNCTION private.brilstash_payload_has_wire_shape(p_payload jsonb)
RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
BEGIN
  DELETE FROM private.brilstash_internal_verifications;
  RETURN true;
END $$;
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('c',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unauthorized'
  THEN RAISE EXCEPTION 'grant not rechecked after revocation'; END IF;
  IF EXISTS (SELECT 1 FROM private.brilstash_internal_verifications)
  THEN RAISE EXCEPTION 'fixture did not revoke grant'; END IF;
END $$;
ROLLBACK TO policy_change;
RELEASE SAVEPOINT policy_change;
