-- One shared database must serve every environment and retained GOP/GPM sender.
-- This is admission only. Never refund. Dispatch once, strictly before 250 ms
-- measured monotonically from BEFORE the committed RPC round trip; otherwise
-- discard the decision. Errors, uncertain commit and unexpected replies deny.
CREATE ROLE jumia_quota_reserver NOLOGIN NOINHERIT;
GRANT jumia_quota_reserver TO authenticator WITH INHERIT FALSE, SET TRUE;
GRANT USAGE ON SCHEMA public TO jumia_quota_reserver;

CREATE SCHEMA jumia_quota_private;
REVOKE ALL ON SCHEMA jumia_quota_private FROM PUBLIC, anon, authenticated,
  service_role, jumia_credential_loader, jumia_quota_reserver;

CREATE TABLE jumia_quota_private.bucket (
  singleton boolean PRIMARY KEY CHECK (singleton),
  observed_at timestamptz NOT NULL
);
INSERT INTO jumia_quota_private.bucket VALUES (true, clock_timestamp());

CREATE TABLE jumia_quota_private.slots (
  jti uuid PRIMARY KEY,
  admitted_at timestamptz NOT NULL
);
ALTER TABLE jumia_quota_private.bucket ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_quota_private.slots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA jumia_quota_private FROM PUBLIC, anon,
  authenticated, service_role, jumia_credential_loader, jumia_quota_reserver;

CREATE FUNCTION public.reserve_jumia_request_slot()
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '200ms'
AS $reserve$
DECLARE
  denied CONSTANT jsonb := '{"granted":false}';
  claims jsonb;
  request_id uuid;
  issued numeric;
  expires numeric;
  previous_sample timestamptz;
  sampled timestamptz;
  epoch_now numeric;
BEGIN
  -- PostgREST authenticates the signature and switches role. Read only its
  -- current claims, never a fallback legacy setting or caller RPC arguments.
  BEGIN
    claims := current_setting('request.jwt.claims', true)::jsonb;
  EXCEPTION WHEN data_exception THEN
    RETURN denied;
  END;
  IF (claims->>'role' = 'jumia_quota_reserver'
      AND claims->>'jumia_quota_context' = 'server-quota-reserve'
      AND jsonb_typeof(claims->'jti') = 'string'
      AND claims->>'jti' ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
      AND jsonb_typeof(claims->'iat') = 'number'
      AND jsonb_typeof(claims->'exp') = 'number'
      AND claims->>'iat' ~ '^[0-9]{1,11}$'
      AND claims->>'exp' ~ '^[0-9]{1,11}$') IS NOT TRUE THEN
    RETURN denied;
  END IF;
  request_id := (claims->>'jti')::uuid;
  issued := (claims->>'iat')::numeric;
  expires := (claims->>'exp')::numeric;

  SELECT observed_at INTO STRICT previous_sample
    FROM jumia_quota_private.bucket WHERE singleton FOR UPDATE;
  sampled := clock_timestamp();
  -- Never age out history or revive a previously expired token on rollback
  -- of the DB clock. Freeze until it catches up, including denied samples.
  IF sampled < previous_sample THEN
    RETURN denied;
  END IF;
  UPDATE jumia_quota_private.bucket SET observed_at = sampled WHERE singleton;
  epoch_now := extract(epoch FROM sampled);
  IF issued > epoch_now OR expires <= epoch_now OR expires - issued > 15 THEN
    RETURN denied;
  END IF;

  -- Keep at most 200 rows. A signed token expires within 15 seconds, well
  -- before its replay fence can age out. The signer must never reissue a jti.
  DELETE FROM jumia_quota_private.slots
    WHERE admitted_at <= sampled - interval '60.250 seconds';
  IF EXISTS (
    SELECT 1 FROM jumia_quota_private.slots
    HAVING count(*) >= 200
      OR count(*) FILTER (WHERE admitted_at > sampled - interval '1.250 seconds') >= 4
  ) THEN
    RETURN denied;
  END IF;
  INSERT INTO jumia_quota_private.slots VALUES (request_id, sampled)
    ON CONFLICT (jti) DO NOTHING;
  RETURN jsonb_build_object('granted', FOUND);
END;
$reserve$;

REVOKE ALL ON FUNCTION public.reserve_jumia_request_slot() FROM PUBLIC, anon,
  authenticated, service_role, jumia_credential_loader, authenticator;
GRANT EXECUTE ON FUNCTION public.reserve_jumia_request_slot() TO jumia_quota_reserver;
