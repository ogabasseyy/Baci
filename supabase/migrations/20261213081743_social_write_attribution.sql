-- Enrich the existing RPC audit row in the same transaction as the write.
-- Header labels are claims only. Never use them for access decisions.
CREATE OR REPLACE FUNCTION private.attribute_social_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  headers jsonb;
  client_label text;
  request_id text;
  session_id text := auth.jwt() ->> 'session_id';
  changed_platforms jsonb;
BEGIN
  BEGIN
    headers := nullif(current_setting('request.headers', true), '')::jsonb;
  EXCEPTION WHEN invalid_text_representation THEN
    headers := NULL;
  END;
  client_label := headers ->> 'x-baci-social-client';
  request_id := headers ->> 'x-baci-social-request';
  SELECT coalesce(jsonb_agg(platform ORDER BY platform), '[]'::jsonb)
    INTO changed_platforms
    FROM unnest(ARRAY['twitter','facebook','instagram','tiktok','youtube',
                      'pinterest','linkedin','snapchat']) AS keys(platform)
   WHERE NEW.changes -> 'before' -> platform IS DISTINCT FROM NEW.changes -> 'after' -> platform;

  NEW.changes := NEW.changes || jsonb_build_object('trace', jsonb_strip_nulls(jsonb_build_object(
    'db_role', CASE WHEN auth.jwt() ->> 'role' IN ('authenticated', 'service_role', 'anon')
      THEN auth.jwt() ->> 'role' ELSE 'unknown' END,
    'transaction_id', pg_current_xact_id()::text,
    'changed_platforms', changed_platforms,
    'reported_client', CASE WHEN client_label ~ '^(web|(android|ios|mobile):([0-9]{1,10}|unknown))$'
      THEN client_label ELSE 'unknown' END,
    'request_id', CASE WHEN request_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      THEN request_id END,
    'session_hash', CASE WHEN session_id IS NOT NULL AND session_id <> ''
      THEN encode(sha256(convert_to('social:v1:' || NEW.merchant_id::text || ':' || session_id, 'UTF8')), 'hex') END
  )));
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.attribute_social_write() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER attribute_social_write BEFORE INSERT ON public.audit_logs
FOR EACH ROW WHEN (NEW.action = 'merchant_social_media_updated')
EXECUTE FUNCTION private.attribute_social_write();
