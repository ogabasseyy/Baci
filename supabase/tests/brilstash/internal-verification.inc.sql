-- Maintenance can issue a temporary read for this approval. API roles cannot.
INSERT INTO private.brilstash_internal_verifications (installation_id, approval_id, token_hash)
SELECT installation_id, id, sha256(convert_to('brilstash:verify:v1:verify_' || repeat('b', 64), 'UTF8'))
FROM private.brilstash_candidate_approvals WHERE candidate_id = '71000000-0000-4000-8000-000000000003';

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
ROLLBACK TO verification_drift;
DELETE FROM private.brilstash_internal_verifications;
DO $$
BEGIN
  IF fixture.read_brilstash_page('verify_' || repeat('b',64), 1, 100, 250000)->>'status'
    IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'revoked verification served'; END IF;
END $$;
ROLLBACK TO verification_drift;
RELEASE SAVEPOINT verification_drift;
