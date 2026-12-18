-- Match the handoff price to the authenticated installation and reject invalid on-demand prices.
GRANT SELECT (source_on_demand) ON private.brilstash_installations TO baci_brilstash_reader;

CREATE OR REPLACE FUNCTION private.brilstash_validate_on_demand_price_floor()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM private.brilstash_installations i
    WHERE i.id = NEW.installation_id AND i.source_on_demand
  ) AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.payload) item
    WHERE CASE WHEN jsonb_typeof(item->'price_naira') = 'number'
      THEN (item->>'price_naira')::numeric < 250000
      ELSE true END
  ) THEN
    RAISE EXCEPTION 'BrilStash pilot listings must meet the 250000 NGN price floor' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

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
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'unauthorized'); END IF;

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
