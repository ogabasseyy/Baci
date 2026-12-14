-- A maintenance-only grant can read one approved, still inactive pilot.
-- Never create a partner credential or change installation / handoff state.
CREATE TABLE private.brilstash_internal_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  installation_id uuid NOT NULL UNIQUE,
  approval_id uuid NOT NULL,
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  issued_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (issued_at <= statement_timestamp()),
  FOREIGN KEY (installation_id, approval_id)
    REFERENCES private.brilstash_candidate_approvals(installation_id, id)
);
CREATE INDEX brilstash_internal_verifications_approval_idx
  ON private.brilstash_internal_verifications(installation_id, approval_id);
ALTER TABLE private.brilstash_internal_verifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY brilstash_no_direct_access ON private.brilstash_internal_verifications
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
REVOKE ALL ON private.brilstash_internal_verifications
  FROM PUBLIC, anon, authenticated, service_role, baci_brilstash_reader;

-- Backstop for interrupted maintenance. The GET reader stays read-only.
CREATE FUNCTION private.brilstash_purge_expired_verifications()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  DELETE FROM private.brilstash_internal_verifications
  WHERE issued_at <= statement_timestamp() - interval '2 minutes';
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.brilstash_purge_expired_verifications()
  FROM PUBLIC, anon, authenticated, service_role, baci_brilstash_reader;
CREATE TRIGGER purge_expired_verifications BEFORE INSERT ON private.brilstash_internal_verifications
  FOR EACH STATEMENT EXECUTE FUNCTION private.brilstash_purge_expired_verifications();

CREATE FUNCTION private.brilstash_internal_snapshot(p_bearer text, p_now timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE claim record;
DECLARE sources jsonb;
DECLARE current_manifest jsonb;
DECLARE denied constant jsonb := '{"status":"unauthorized"}';
BEGIN
  SELECT v.id AS verification_id, i.id, i.merchant_id, g.id AS generation_id, g.payload, g.payload_digest, g.source_manifest
  INTO claim
  FROM private.brilstash_internal_verifications v
  JOIN private.brilstash_installations i ON i.id = v.installation_id
  JOIN private.brilstash_candidate_approvals a ON a.installation_id = i.id AND a.id = v.approval_id
  JOIN private.brilstash_generations g ON g.installation_id = i.id AND g.id = a.candidate_id
  WHERE v.token_hash = sha256(convert_to('brilstash:verify:v1:' || p_bearer, 'UTF8'))
    AND v.issued_at <= p_now AND v.issued_at + interval '2 minutes' > p_now
    AND i.admission = 'unactivated' AND i.retired_at IS NULL AND i.activated_at IS NULL
    AND i.active_generation_id IS NULL AND i.intended_credential_id IS NULL
    AND i.single_page_only AND i.source_on_demand
    AND NOT EXISTS (SELECT 1 FROM private.brilstash_credentials c WHERE c.installation_id = i.id)
    AND a.catalogue_revision = i.catalogue_revision AND g.catalogue_revision = i.catalogue_revision
    AND g.expected_active_generation_id IS NULL AND a.payload_digest = g.payload_digest
    -- No partner pulls exist before configuration. Once configured, also
    -- enforce the live reader's scheduled-pull and protected-until horizon.
    AND (NOT EXISTS (SELECT 1 FROM private.brilstash_drain_policies d WHERE d.installation_id = i.id)
      OR private.brilstash_read_is_fresh(i.id, g.source_read_at, p_now))
    AND g.source_read_at <= p_now
    AND g.source_read_at + interval '26 hours' > p_now + interval '10 seconds';
  IF NOT FOUND THEN RETURN denied; END IF;

  SELECT jsonb_agg(s.row) INTO sources FROM private.brilstash_source_rows(claim.id, claim.merchant_id) s(row);
  -- Rebuild the exact staging manifest. Wire equality alone misses a
  -- remapped source or a newer review with identical display text.
  SELECT jsonb_agg(jsonb_build_object(
    'externalId', l.external_id, 'sourceKind', l.source_kind, 'sourceId', l.source_id,
    'parentProductId', l.parent_product_id, 'reviewedIdentity', l.reviewed_identity,
    'factsRevision', l.approved_facts_revision::text,
    'stockWithdrawalId', source.row->'inventory'->'approvalId',
    'display', private.brilstash_source_display(source.row)
  ) ORDER BY l.external_id COLLATE "C")
  INTO current_manifest FROM private.brilstash_listings l
  JOIN jsonb_array_elements(sources) source(row) ON source.row->>'externalId' = l.external_id
  WHERE l.installation_id = claim.id AND l.retired_at IS NULL
    AND source.row->>'factsRevision' = l.approved_facts_revision::text;

  IF jsonb_array_length(claim.payload) IS DISTINCT FROM 7
    OR jsonb_array_length(current_manifest) IS DISTINCT FROM 7
    OR current_manifest IS DISTINCT FROM claim.source_manifest
    OR encode(sha256(convert_to(private.brilstash_canonical_json(claim.payload), 'UTF8')), 'hex')
      IS DISTINCT FROM claim.payload_digest
    OR private.brilstash_payload_has_wire_shape(claim.payload) IS NOT TRUE
    OR private.brilstash_candidate_matches_sources(claim.payload, sources) IS NOT TRUE
    OR private.brilstash_candidate_display_is_authoritative(claim.merchant_id, claim.payload, sources) IS NOT TRUE
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(claim.payload) item
      WHERE item->'stock_quantity' IS DISTINCT FROM '100'::jsonb
        OR ((item->>'price_naira')::numeric >= 250000) IS NOT TRUE)
  THEN RETURN denied; END IF;

  -- Correlate only to the temporary grant, never to a partner credential.
  RETURN jsonb_build_object('status', 'ok', 'products', claim.payload, 'totalCount', 7, 'totalPages', 1,
    'generationId', claim.generation_id, 'credentialId', claim.verification_id, 'payloadDigest', claim.payload_digest);
END;
$$;
REVOKE ALL ON FUNCTION private.brilstash_internal_snapshot(text, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role, baci_brilstash_reader;

-- Each complete validation uses one coherent snapshot. The two SELECTs in
-- this VOLATILE function see separate READ COMMITTED snapshots even under
-- the STABLE public reader (see verification-concurrency.sh).
CREATE FUNCTION private.brilstash_verify_approved_page(p_bearer text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE first_read jsonb;
DECLARE confirmed jsonb;
BEGIN
  SELECT private.brilstash_internal_snapshot(p_bearer, clock_timestamp()) INTO first_read;
  IF first_read->>'status' IS DISTINCT FROM 'ok' THEN RETURN '{"status":"unauthorized"}'; END IF;
  -- Couple the entire second validation and the final liveness check in
  -- one statement, with the same snapshot for sources and authorization.
  WITH checked AS MATERIALIZED (
    SELECT private.brilstash_internal_snapshot(p_bearer, clock_timestamp()) AS page
  )
  SELECT checked.page INTO confirmed FROM checked
  WHERE checked.page = first_read AND EXISTS (
    SELECT 1 FROM private.brilstash_internal_verifications v
    JOIN private.brilstash_installations i ON i.id = v.installation_id
    JOIN private.brilstash_candidate_approvals a ON a.installation_id = i.id AND a.id = v.approval_id
    JOIN private.brilstash_generations g ON g.installation_id = i.id AND g.id = a.candidate_id
    WHERE v.id = (checked.page->>'credentialId')::uuid
      AND v.token_hash = sha256(convert_to('brilstash:verify:v1:' || p_bearer, 'UTF8'))
      AND v.issued_at + interval '2 minutes' > clock_timestamp()
      AND g.id = (checked.page->>'generationId')::uuid AND g.catalogue_revision = i.catalogue_revision
      AND g.source_read_at + interval '26 hours' > clock_timestamp() + interval '10 seconds'
      AND (NOT EXISTS (SELECT 1 FROM private.brilstash_drain_policies d WHERE d.installation_id = i.id)
        OR private.brilstash_read_is_fresh(i.id, g.source_read_at, clock_timestamp()))
      AND i.admission = 'unactivated' AND i.retired_at IS NULL AND i.activated_at IS NULL
      AND i.active_generation_id IS NULL AND i.intended_credential_id IS NULL
      AND i.single_page_only AND i.source_on_demand
      AND NOT EXISTS (SELECT 1 FROM private.brilstash_credentials c WHERE c.installation_id = i.id)
  );
  IF NOT FOUND THEN RETURN '{"status":"unauthorized"}'; END IF;
  RETURN confirmed;
END;
$$;
REVOKE ALL ON FUNCTION private.brilstash_verify_approved_page(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.brilstash_verify_approved_page(text) TO baci_brilstash_reader;

CREATE OR REPLACE FUNCTION public.read_brilstash_page(p_bearer text, p_page integer, p_limit integer, p_min_price numeric)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE access_claim record;
DECLARE page_result jsonb;
BEGIN
  IF p_bearer IS NULL OR octet_length(p_bearer) NOT BETWEEN 32 AND 256
    OR p_bearer !~ '^[A-Za-z0-9_-]+$' THEN
    RETURN jsonb_build_object('status', 'unauthorized');
  END IF;
  IF NOT private.brilstash_ingress_is_authorized(p_bearer) THEN
    RETURN jsonb_build_object('status', 'ingress_unavailable');
  END IF;
  SELECT i.id AS installation_id, i.admission, i.retired_at, i.single_page_only, i.source_on_demand,
    c.id AS credential_id, g.id AS generation_id, g.source_read_at, g.payload, g.payload_digest
  INTO access_claim
  FROM private.brilstash_credentials c
  JOIN private.brilstash_installations i ON i.id = c.installation_id
  LEFT JOIN private.brilstash_generations g ON g.installation_id = i.id AND g.id = i.active_generation_id
  WHERE c.bearer_digest = sha256(convert_to(p_bearer, 'UTF8'))
    AND c.revoked_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > statement_timestamp());
  IF NOT FOUND THEN
    -- Existing partner bearers take precedence regardless of their format.
    IF p_bearer ~ '^verify_[0-9a-f]{64}$' AND p_page = 1 AND p_limit = 100 AND p_min_price = 250000 THEN
      RETURN private.brilstash_verify_approved_page(p_bearer);
    END IF;
    RETURN jsonb_build_object('status', 'unauthorized');
  END IF;

  IF p_page IS NULL OR p_page < 1 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
    OR p_min_price IS NULL OR p_min_price NOT BETWEEN 0 AND 9007199254740991
    OR (access_claim.single_page_only AND (
      p_page <> 1 OR p_limit < 7
      OR p_min_price <> CASE WHEN access_claim.source_on_demand THEN 250000 ELSE 0 END
    ))
  THEN RETURN jsonb_build_object('status', 'invalid_query'); END IF;

  IF access_claim.admission <> 'open' OR access_claim.retired_at IS NOT NULL
    OR access_claim.generation_id IS NULL
    OR NOT private.brilstash_read_is_fresh(access_claim.installation_id, access_claim.source_read_at, statement_timestamp())
    OR NOT private.brilstash_active_generation_is_eligible(access_claim.installation_id, access_claim.generation_id)
  THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;

  -- A filtered subset would make BrilStash remove otherwise active listings.
  IF access_claim.single_page_only AND p_min_price = 250000 AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(access_claim.payload) item
    WHERE CASE WHEN jsonb_typeof(item->'price_naira') = 'number'
      THEN (item->>'price_naira')::numeric < p_min_price
      ELSE true END
  ) THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;

  WITH matched AS MATERIALIZED (
    SELECT item, ord FROM jsonb_array_elements(access_claim.payload) WITH ORDINALITY rows(item, ord)
    WHERE (item->>'price_naira')::numeric >= p_min_price
  ), paged AS (
    SELECT item, ord FROM matched
    ORDER BY ord LIMIT p_limit OFFSET ((p_page::bigint - 1) * p_limit)
  )
  SELECT jsonb_build_object(
    'status', 'ok', 'products', COALESCE((SELECT jsonb_agg(item ORDER BY ord) FROM paged), '[]'::jsonb),
    'totalCount', count(*), 'totalPages', (count(*) + p_limit - 1) / p_limit,
    'generationId', access_claim.generation_id, 'credentialId', access_claim.credential_id,
    'payloadDigest', access_claim.payload_digest
  ) INTO page_result FROM matched;
  RETURN page_result;
END;
$$;
