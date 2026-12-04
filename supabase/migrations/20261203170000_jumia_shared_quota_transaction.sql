-- Use the same short/minute bucket for existing reads and a future atomic
-- stock attempt. The private function is not a new callable provider route.
BEGIN;

CREATE FUNCTION jumia_quota_private.take_slot(request_id uuid,issued numeric,expires numeric)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = ''
SET lock_timeout = '200ms'
AS $reserve$
DECLARE
  previous_sample timestamptz;
  sampled timestamptz;
  epoch_now numeric;
BEGIN
  IF request_id IS NULL OR issued IS NULL OR expires IS NULL
    OR issued NOT BETWEEN 0 AND 99999999999 OR expires NOT BETWEEN 0 AND 99999999999
    OR trunc(issued)<>issued OR trunc(expires)<>expires THEN
    RETURN false;
  END IF;
  SELECT observed_at INTO STRICT previous_sample
    FROM jumia_quota_private.bucket WHERE singleton FOR UPDATE;
  sampled := clock_timestamp();
  -- Never age out history or revive a previously expired token on rollback
  -- of the DB clock. Freeze until it catches up, including denied samples.
  IF sampled < previous_sample THEN
    RETURN false;
  END IF;
  UPDATE jumia_quota_private.bucket SET observed_at = sampled WHERE singleton;
  epoch_now := extract(epoch FROM sampled);
  IF issued > epoch_now OR expires <= epoch_now OR expires - issued > 15 THEN
    RETURN false;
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
    RETURN false;
  END IF;
  INSERT INTO jumia_quota_private.slots VALUES (request_id, sampled)
    ON CONFLICT (jti) DO NOTHING;
  RETURN FOUND;
END;
$reserve$;

REVOKE ALL ON FUNCTION jumia_quota_private.take_slot(uuid,numeric,numeric)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_credential_loader,jumia_quota_reserver;

CREATE OR REPLACE FUNCTION public.reserve_jumia_request_slot()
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

  RETURN jsonb_build_object('granted',jumia_quota_private.take_slot(request_id,issued,expires));
END;
$reserve$;

COMMIT;
