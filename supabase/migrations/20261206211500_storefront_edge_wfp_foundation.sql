-- PR 5: Cloudflare Workers for Platforms edge routing columns, scalar resolver,
-- and append-only audit_logs guard for storefront_worker_* deployment records.

ALTER TABLE public.merchants
  ADD COLUMN IF NOT EXISTS custom_storefront_edge_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS custom_storefront_edge_switched_at timestamptz;

ALTER TABLE public.domains
  ADD COLUMN IF NOT EXISTS edge_switched_at timestamptz;

-- Compiled WfP releases cryptographically bind `merchantSlug` into signed banners,
-- `/published/<slug>/<digest>/assets/<id>` URLs, and R2 `routing/slugs/<slug>.json`.
-- Atomically reset `custom_storefront_edge_enabled` on slug rename (`rename_merchant_slug`)
-- so `<new-slug>.usebaci.com` and custom domains serve from origin without 404s until a
-- release compiled for `<new-slug>` is promoted.
CREATE OR REPLACE FUNCTION public.disable_storefront_edge_on_slug_rename()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF OLD.slug IS DISTINCT FROM NEW.slug THEN
    NEW.custom_storefront_edge_enabled := false;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_merchants_disable_edge_on_slug_rename ON public.merchants;
CREATE TRIGGER trg_merchants_disable_edge_on_slug_rename
  BEFORE UPDATE OF slug ON public.merchants
  FOR EACH ROW
  WHEN (OLD.slug IS DISTINCT FROM NEW.slug)
  EXECUTE FUNCTION public.disable_storefront_edge_on_slug_rename();

CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE IF NOT EXISTS private.storefront_worker_audit_secret (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  secret_sha256 text NOT NULL CHECK (pg_catalog.char_length(secret_sha256) = 64),
  previous_secret_sha256 text CHECK (
    previous_secret_sha256 IS NULL
    OR pg_catalog.char_length(previous_secret_sha256) = 64
  ),
  previous_secret_expires_at timestamptz
);

REVOKE ALL ON TABLE private.storefront_worker_audit_secret
  FROM PUBLIC, anon, authenticated, service_role;

DROP FUNCTION IF EXISTS private.set_storefront_worker_audit_secret(text);
DROP FUNCTION IF EXISTS private.set_storefront_worker_audit_secret(text, boolean);
CREATE OR REPLACE FUNCTION private.set_storefront_worker_audit_secret(
  p_token text,
  p_retain_previous boolean DEFAULT true,
  p_grace_seconds integer DEFAULT 900
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_new_sha256 text;
  v_bounded_grace integer;
BEGIN
  IF p_token IS NULL OR pg_catalog.octet_length(pg_catalog.btrim(p_token)) < 32 THEN
    RAISE EXCEPTION 'storefront_worker audit broker token must be at least 32 bytes'
      USING ERRCODE = '22023';
  END IF;
  v_new_sha256 := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.btrim(p_token), 'UTF8')),
    'hex'
  );
  v_bounded_grace := LEAST(GREATEST(COALESCE(p_grace_seconds, 900), 0), 86400);
  INSERT INTO private.storefront_worker_audit_secret (
    id,
    secret_sha256,
    previous_secret_sha256,
    previous_secret_expires_at
  )
  VALUES (true, v_new_sha256, NULL, NULL)
  ON CONFLICT (id) DO UPDATE
    SET previous_secret_sha256 = CASE
          WHEN p_retain_previous IS TRUE
            AND v_bounded_grace > 0
            AND private.storefront_worker_audit_secret.secret_sha256 <> EXCLUDED.secret_sha256
          THEN private.storefront_worker_audit_secret.secret_sha256
          WHEN p_retain_previous IS TRUE
            AND v_bounded_grace > 0
            AND private.storefront_worker_audit_secret.previous_secret_expires_at > pg_catalog.now()
          THEN private.storefront_worker_audit_secret.previous_secret_sha256
          ELSE NULL
        END,
        previous_secret_expires_at = CASE
          WHEN p_retain_previous IS TRUE
            AND v_bounded_grace > 0
            AND private.storefront_worker_audit_secret.secret_sha256 <> EXCLUDED.secret_sha256
          THEN pg_catalog.now() + pg_catalog.make_interval(secs => v_bounded_grace)
          WHEN p_retain_previous IS TRUE
            AND v_bounded_grace > 0
            AND private.storefront_worker_audit_secret.previous_secret_expires_at > pg_catalog.now()
          THEN private.storefront_worker_audit_secret.previous_secret_expires_at
          ELSE NULL
        END,
        secret_sha256 = EXCLUDED.secret_sha256;
END;
$$;

REVOKE ALL ON FUNCTION private.set_storefront_worker_audit_secret(text, boolean, integer)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.validate_storefront_worker_audit_log_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_expected_sha256 text;
  v_previous_sha256 text;
  v_previous_expires_at timestamptz;
  v_supplied_token text;
  v_supplied_sha256 text;
BEGIN
  IF NEW.resource_type = 'storefront_worker'
     OR pg_catalog.starts_with(NEW.action, 'storefront_worker_') THEN
    IF NEW.merchant_id IS NULL
       OR NEW.user_id IS NULL
       OR NEW.resource_type <> 'storefront_worker'
       OR NEW.action NOT IN (
         'storefront_worker_preview_deploy',
         'storefront_worker_prod_deploy',
         'storefront_worker_rollback',
         'storefront_worker_unpublish'
       ) THEN
      RAISE EXCEPTION 'invalid storefront_worker audit_logs record'
        USING ERRCODE = '42501';
    END IF;

    IF (auth.uid() IS NOT NULL AND NEW.user_id <> auth.uid())
       OR NOT EXISTS (
         SELECT 1
         FROM public.merchants AS m
         WHERE m.id = NEW.merchant_id
           AND m.user_id = NEW.user_id
       ) THEN
      RAISE EXCEPTION 'actor does not own merchant for storefront_worker audit_logs insert'
        USING ERRCODE = '42501';
    END IF;

    -- Fail closed against direct PostgREST merchant-owner forgery: require the server
    -- broker's secret token (verified by SHA-256 against active hash or time-bounded
    -- rotation grace hash in private.storefront_worker_audit_secret) and strip `brokerToken`.
    SELECT s.secret_sha256, s.previous_secret_sha256, s.previous_secret_expires_at
    INTO v_expected_sha256, v_previous_sha256, v_previous_expires_at
    FROM private.storefront_worker_audit_secret AS s
    WHERE s.id IS TRUE;

    v_supplied_token := pg_catalog.btrim(
      COALESCE(
        NULLIF(
          pg_catalog.current_setting('baci.storefront_worker_broker_token', true),
          ''
        ),
        NEW.changes->>'brokerToken',
        ''
      )
    );
    IF v_expected_sha256 IS NULL OR v_supplied_token = '' THEN
      RAISE EXCEPTION 'missing or invalid broker attestation for storefront_worker audit_logs insert'
        USING ERRCODE = '42501';
    END IF;
    v_supplied_sha256 := pg_catalog.encode(
      pg_catalog.sha256(pg_catalog.convert_to(v_supplied_token, 'UTF8')),
      'hex'
    );
    IF v_supplied_sha256 <> pg_catalog.lower(v_expected_sha256)
       AND (
         v_previous_sha256 IS NULL
         OR v_previous_expires_at IS NULL
         OR v_previous_expires_at <= pg_catalog.now()
         OR v_supplied_sha256 <> pg_catalog.lower(v_previous_sha256)
       ) THEN
      RAISE EXCEPTION 'missing or invalid broker attestation for storefront_worker audit_logs insert'
        USING ERRCODE = '42501';
    END IF;

    NEW.changes := (COALESCE(NEW.changes, '{}'::jsonb) - 'brokerToken')
      || pg_catalog.jsonb_build_object('brokerAttested', true);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_storefront_worker_insert_guard ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_storefront_worker_insert_guard
  BEFORE INSERT ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_storefront_worker_audit_log_insert();

REVOKE INSERT, UPDATE, DELETE ON TABLE public.audit_logs FROM PUBLIC, anon;

CREATE OR REPLACE FUNCTION public.prevent_storefront_worker_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF OLD.resource_type = 'storefront_worker'
     OR pg_catalog.starts_with(OLD.action, 'storefront_worker_')
     OR (TG_OP = 'UPDATE' AND (
       NEW.resource_type = 'storefront_worker'
       OR pg_catalog.starts_with(NEW.action, 'storefront_worker_')
     )) THEN
    RAISE EXCEPTION 'storefront_worker audit_logs records are append-only and cannot be modified or deleted'
      USING ERRCODE = '55000';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_storefront_worker_append_only ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_storefront_worker_append_only
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_storefront_worker_audit_log_mutation();

CREATE OR REPLACE FUNCTION public.prevent_storefront_worker_audit_log_truncate()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  -- TRUNCATE holds ACCESS EXCLUSIVE on public.audit_logs, so under READ COMMITTED a
  -- fresh statement snapshot sees every committed storefront_worker row. Fail closed
  -- under REPEATABLE READ / SERIALIZABLE where a stale transaction snapshot could
  -- predate concurrent commits that landed before lock acquisition.
  IF pg_catalog.lower(pg_catalog.current_setting('transaction_isolation')) <> 'read committed' THEN
    RAISE EXCEPTION 'public.audit_logs TRUNCATE requires READ COMMITTED isolation to verify append-only storefront_worker evidence'
      USING ERRCODE = '55000';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.audit_logs AS a
    WHERE a.resource_type = 'storefront_worker'
       OR pg_catalog.starts_with(a.action, 'storefront_worker_')
    LIMIT 1
  ) THEN
    RAISE EXCEPTION 'public.audit_logs cannot be truncated while append-only storefront_worker audit_logs records exist'
      USING ERRCODE = '55000';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_storefront_worker_no_truncate ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_storefront_worker_no_truncate
  BEFORE TRUNCATE ON public.audit_logs
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.prevent_storefront_worker_audit_log_truncate();

-- Client roles lose TRUNCATE privilege directly via REVOKE, while privileged maintenance/fixture
-- roles may truncate `public.audit_logs` ONLY when zero `storefront_worker` evidence rows exist.
-- Routine retention/archival of non-worker rows executes via `private.prune_non_worker_audit_logs`,
-- which deletes non-worker rows while preserving all `storefront_worker` evidence intact.
REVOKE TRUNCATE ON TABLE public.audit_logs FROM PUBLIC, anon, authenticated;
COMMENT ON FUNCTION public.prevent_storefront_worker_audit_log_truncate() IS
  'Blocks TRUNCATE on public.audit_logs whenever append-only storefront_worker evidence rows exist; archive non-worker audit rows via private.prune_non_worker_audit_logs(timestamptz).';

DROP FUNCTION IF EXISTS private.prune_non_worker_audit_logs(timestamptz);
CREATE OR REPLACE FUNCTION private.prune_non_worker_audit_logs(
  p_before timestamptz
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_deleted bigint := 0;
BEGIN
  IF p_before IS NULL THEN
    RAISE EXCEPTION 'p_before cutoff timestamp is required'
      USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.audit_logs AS a
  WHERE a."timestamp" < p_before
    AND COALESCE(a.resource_type, '') <> 'storefront_worker'
    AND NOT COALESCE(pg_catalog.starts_with(a.action, 'storefront_worker_'), false);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION private.prune_non_worker_audit_logs(timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

DROP FUNCTION IF EXISTS public.resolve_storefront_edge_routing(text);
DROP FUNCTION IF EXISTS public.resolve_storefront_edge_routing(text, uuid);

CREATE OR REPLACE FUNCTION public.resolve_storefront_edge_routing(
  p_slug text,
  p_merchant_id uuid DEFAULT NULL
)
RETURNS TABLE(
  custom_domain text,
  edge_enabled boolean,
  edge_switched_at timestamptz,
  active_domains text[],
  merchant_slug text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  WITH normalized_input AS (
    SELECT
      CASE
        WHEN p_slug IS NOT NULL
          AND pg_catalog.octet_length(p_slug) <= 254
          AND pg_catalog.btrim(p_slug) <> ''
        THEN pg_catalog.lower(pg_catalog.btrim(p_slug))
        ELSE NULL
      END AS slug,
      p_merchant_id AS merchant_id
    WHERE p_merchant_id IS NOT NULL
      OR (
        p_slug IS NOT NULL
        AND pg_catalog.octet_length(p_slug) <= 254
        AND pg_catalog.btrim(p_slug) <> ''
      )
  ),
  target_merchant AS (
    SELECT
      m.id,
      pg_catalog.lower(pg_catalog.btrim(m.slug)) AS merchant_slug,
      COALESCE(m.custom_storefront_edge_enabled, false) AS edge_enabled,
      m.custom_storefront_edge_switched_at AS merchant_edge_switched_at
    FROM public.merchants AS m
    CROSS JOIN normalized_input AS input
    WHERE m.is_published IS TRUE
      AND (
        (input.merchant_id IS NOT NULL AND m.id = input.merchant_id)
        OR (input.merchant_id IS NULL AND m.slug = input.slug)
      )
    LIMIT 1
  ),
  eligible_domains AS (
    SELECT
      pg_catalog.lower(pg_catalog.btrim(d.domain::text)) AS domain,
      d.edge_switched_at,
      COALESCE(d.is_primary, false) AS is_primary
    FROM target_merchant AS tm
    JOIN public.domains AS d
      ON d.merchant_id = tm.id
    WHERE d.status = 'active'
      AND d.domain_type IN ('custom', 'purchased')
      AND pg_catalog.btrim(d.domain::text) <> ''
  ),
  deduped_domains AS (
    SELECT DISTINCT ON (ed.domain)
      ed.domain,
      ed.edge_switched_at,
      ed.is_primary
    FROM eligible_domains AS ed
    ORDER BY ed.domain ASC, ed.is_primary DESC, ed.edge_switched_at DESC NULLS LAST
  ),
  chosen_domain AS (
    SELECT dd.domain, dd.edge_switched_at
    FROM deduped_domains AS dd
    ORDER BY dd.is_primary DESC, dd.domain ASC
    LIMIT 1
  ),
  all_active_domains AS (
    SELECT COALESCE(
      pg_catalog.array_agg(dd.domain ORDER BY dd.is_primary DESC, dd.domain ASC),
      ARRAY[]::text[]
    ) AS domains
    FROM deduped_domains AS dd
  )
  SELECT
    cd.domain AS custom_domain,
    tm.edge_enabled,
    COALESCE(cd.edge_switched_at, tm.merchant_edge_switched_at) AS edge_switched_at,
    aad.domains AS active_domains,
    tm.merchant_slug
  FROM target_merchant AS tm
  CROSS JOIN all_active_domains AS aad
  LEFT JOIN chosen_domain AS cd ON true;
$$;

COMMENT ON FUNCTION public.resolve_storefront_edge_routing(text, uuid) IS
  'Anonymous-safe scalar routing lookup returning canonical primary custom domain, all active custom/purchased domains, current merchant_slug, custom_storefront_edge_enabled flag, and passthrough edge_switched_at timestamp (matching by p_merchant_id when provided so custom domains remain routable across rename_merchant_slug).';

REVOKE ALL ON FUNCTION public.resolve_storefront_edge_routing(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_storefront_edge_routing(text, uuid)
  TO anon, authenticated;

DROP FUNCTION IF EXISTS public.resolve_storefront_preview_routing(uuid);
DROP FUNCTION IF EXISTS public.resolve_storefront_preview_routing(uuid, text, text);

CREATE INDEX IF NOT EXISTS idx_audit_logs_storefront_worker_merchant_ts
  ON public.audit_logs (merchant_id, "timestamp" DESC)
  WHERE resource_type = 'storefront_worker' AND status = 'success';

CREATE OR REPLACE FUNCTION public.resolve_storefront_preview_routing(
  p_merchant_id uuid,
  p_slug text,
  p_build_digest text
)
RETURNS TABLE(
  is_published boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT
    COALESCE(m.is_published, false) AS is_published
  FROM public.merchants AS m
  WHERE p_merchant_id IS NOT NULL
    AND p_slug IS NOT NULL
    AND p_build_digest IS NOT NULL
    AND pg_catalog.octet_length(p_slug) <= 254
    AND pg_catalog.char_length(pg_catalog.btrim(p_build_digest)) = 64
    AND m.id = p_merchant_id
    AND pg_catalog.lower(pg_catalog.btrim(m.slug)) = pg_catalog.lower(pg_catalog.btrim(p_slug))
    AND EXISTS (
      SELECT 1
      FROM public.audit_logs AS a
      WHERE a.merchant_id = m.id
        AND a.resource_type = 'storefront_worker'
        AND a.action = 'storefront_worker_preview_deploy'
        AND a.status = 'success'
        AND pg_catalog.lower(COALESCE(a.changes->>'buildDigest', '')) =
          pg_catalog.lower(pg_catalog.btrim(p_build_digest))
        AND NOT EXISTS (
          SELECT 1
          FROM public.audit_logs AS u
          WHERE u.merchant_id = m.id
            AND u.resource_type = 'storefront_worker'
            AND u.action = 'storefront_worker_unpublish'
            AND u.status = 'success'
            AND u."timestamp" >= a."timestamp"
        )
    )
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.resolve_storefront_preview_routing(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_storefront_preview_routing(uuid, text, text)
  TO anon, authenticated;

DROP FUNCTION IF EXISTS public.set_storefront_edge_serving_state(uuid, boolean, text, timestamptz);
DROP FUNCTION IF EXISTS public.set_storefront_edge_serving_state(uuid, boolean, text, timestamptz, boolean);

CREATE OR REPLACE FUNCTION public.set_storefront_edge_serving_state(
  p_merchant_id uuid,
  p_edge_enabled boolean,
  p_broker_token text,
  p_switched_at timestamptz DEFAULT NULL,
  p_clear_switched_at boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_expected_sha256 text;
  v_previous_sha256 text;
  v_previous_expires_at timestamptz;
  v_supplied_token text;
  v_supplied_sha256 text;
BEGIN
  IF p_merchant_id IS NULL OR p_edge_enabled IS NULL THEN
    RAISE EXCEPTION 'merchant_id and edge_enabled are required'
      USING ERRCODE = '22023';
  END IF;

  IF auth.uid() IS NULL
     OR COALESCE(
       NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
       (NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
     ) IS DISTINCT FROM 'authenticated'
     OR NOT EXISTS (
       SELECT 1
       FROM public.merchants AS m
       WHERE m.id = p_merchant_id
         AND m.user_id = auth.uid()
     ) THEN
    RAISE EXCEPTION 'actor does not own merchant for storefront edge state update'
      USING ERRCODE = '42501';
  END IF;

  SELECT s.secret_sha256, s.previous_secret_sha256, s.previous_secret_expires_at
  INTO v_expected_sha256, v_previous_sha256, v_previous_expires_at
  FROM private.storefront_worker_audit_secret AS s
  WHERE s.id IS TRUE;

  v_supplied_token := pg_catalog.btrim(COALESCE(p_broker_token, ''));
  IF v_expected_sha256 IS NULL OR v_supplied_token = '' THEN
    RAISE EXCEPTION 'missing or invalid broker attestation for storefront edge state update'
      USING ERRCODE = '42501';
  END IF;
  v_supplied_sha256 := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_supplied_token, 'UTF8')),
    'hex'
  );
  IF v_supplied_sha256 <> pg_catalog.lower(v_expected_sha256)
     AND (
       v_previous_sha256 IS NULL
       OR v_previous_expires_at IS NULL
       OR v_previous_expires_at <= pg_catalog.now()
       OR v_supplied_sha256 <> pg_catalog.lower(v_previous_sha256)
     ) THEN
    RAISE EXCEPTION 'missing or invalid broker attestation for storefront edge state update'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.merchants AS m
  SET custom_storefront_edge_enabled = p_edge_enabled,
      custom_storefront_edge_switched_at = CASE
        WHEN p_edge_enabled IS TRUE THEN COALESCE(
          p_switched_at,
          m.custom_storefront_edge_switched_at,
          pg_catalog.now()
        )
        WHEN COALESCE(p_clear_switched_at, false) IS TRUE THEN NULL
        ELSE m.custom_storefront_edge_switched_at
      END
  WHERE m.id = p_merchant_id;

  IF p_edge_enabled IS TRUE THEN
    UPDATE public.domains AS d
    SET edge_switched_at = COALESCE(p_switched_at, d.edge_switched_at, pg_catalog.now())
    WHERE d.merchant_id = p_merchant_id
      AND d.status = 'active'
      AND d.domain_type IN ('custom', 'purchased');
  ELSIF COALESCE(p_clear_switched_at, false) IS TRUE THEN
    UPDATE public.domains AS d
    SET edge_switched_at = NULL
    WHERE d.merchant_id = p_merchant_id
      AND d.status = 'active'
      AND d.domain_type IN ('custom', 'purchased');
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.set_storefront_edge_serving_state(uuid, boolean, text, timestamptz, boolean)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.set_storefront_edge_serving_state(uuid, boolean, text, timestamptz, boolean)
  TO authenticated;

DROP FUNCTION IF EXISTS public.record_storefront_worker_audit_log(uuid, text, text, text, text, jsonb, text);
CREATE OR REPLACE FUNCTION public.record_storefront_worker_audit_log(
  p_merchant_id uuid,
  p_action text,
  p_resource_id text,
  p_status text,
  p_broker_token text,
  p_changes jsonb DEFAULT '{}'::jsonb,
  p_error_message text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_actor uuid;
  v_prev_token text;
BEGIN
  v_actor := auth.uid();
  IF v_actor IS NULL
     OR COALESCE(
       NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
       (NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
     ) IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'actor does not own merchant for storefront_worker audit_logs insert'
      USING ERRCODE = '42501';
  END IF;

  v_prev_token := pg_catalog.current_setting('baci.storefront_worker_broker_token', true);
  PERFORM pg_catalog.set_config(
    'baci.storefront_worker_broker_token',
    COALESCE(p_broker_token, ''),
    true
  );
  BEGIN
    INSERT INTO public.audit_logs (
      user_id,
      merchant_id,
      action,
      resource_type,
      resource_id,
      changes,
      status,
      error_message
    )
    VALUES (
      v_actor,
      p_merchant_id,
      p_action,
      'storefront_worker',
      p_resource_id,
      COALESCE(p_changes, '{}'::jsonb) - 'brokerToken',
      p_status,
      p_error_message
    );
    PERFORM pg_catalog.set_config(
      'baci.storefront_worker_broker_token',
      COALESCE(v_prev_token, ''),
      true
    );
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config(
      'baci.storefront_worker_broker_token',
      COALESCE(v_prev_token, ''),
      true
    );
    RAISE;
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.record_storefront_worker_audit_log(uuid, text, text, text, text, jsonb, text)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.record_storefront_worker_audit_log(uuid, text, text, text, text, jsonb, text)
  TO authenticated;
