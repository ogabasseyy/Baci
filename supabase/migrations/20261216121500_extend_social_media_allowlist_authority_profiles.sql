-- Extend the merchant social_media allowlist to include authority profile
-- keys (github, crunchbase, wikidata, wikipedia) across the guarded RPC,
-- internal merge RPC, and audit-attribution trigger.

CREATE OR REPLACE FUNCTION public.update_merchant_social_media_internal(
  p_merchant_id uuid,
  p_social_media jsonb DEFAULT '{}'::jsonb,
  p_clear boolean DEFAULT false,
  p_settings jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_social_media jsonb;
  v_vat_registration_status text;
  v_tax_identification_number text;
  v_legal_entity_name text;
  v_registered_address jsonb;
  v_state_code character varying(10);
  v_updated_at timestamp with time zone;
  v_should_update_social boolean := p_clear OR p_social_media <> '{}'::jsonb;
  v_should_update_settings boolean := p_settings <> '{}'::jsonb;
BEGIN
  IF p_merchant_id IS NULL THEN
    RAISE EXCEPTION 'merchant_id_required' USING ERRCODE = '22023';
  END IF;

  IF COALESCE((SELECT auth.role()), '') <> 'service_role'
    AND NOT public.check_staff_permission(
      (SELECT auth.uid()),
      p_merchant_id,
      'settings',
      'edit'
    ) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  IF p_social_media IS NULL OR pg_catalog.jsonb_typeof(p_social_media) <> 'object' THEN
    RAISE EXCEPTION 'invalid_social_media_payload' USING ERRCODE = '22023';
  END IF;

  IF p_settings IS NULL OR pg_catalog.jsonb_typeof(p_settings) <> 'object' THEN
    RAISE EXCEPTION 'invalid_settings_payload' USING ERRCODE = '22023';
  END IF;

  IF NOT v_should_update_social AND NOT v_should_update_settings THEN
    RAISE EXCEPTION 'no_changes_provided' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_catalog.jsonb_object_keys(p_social_media) AS social_key(key)
     WHERE social_key.key NOT IN (
       'twitter',
       'facebook',
       'instagram',
       'tiktok',
       'youtube',
       'pinterest',
       'linkedin',
       'snapchat',
       'github',
       'crunchbase',
       'wikidata',
       'wikipedia'
     )
  ) THEN
    RAISE EXCEPTION 'invalid_social_media_key' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_catalog.jsonb_each(p_social_media) AS social_entry(key, value)
     WHERE pg_catalog.jsonb_typeof(social_entry.value) NOT IN ('string', 'null')
        OR (
          pg_catalog.jsonb_typeof(social_entry.value) = 'string'
          AND pg_catalog.length(pg_catalog.btrim(social_entry.value #>> '{}')) > 255
        )
  ) THEN
    RAISE EXCEPTION 'invalid_social_media_value' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_catalog.jsonb_object_keys(p_settings) AS setting_key(key)
     WHERE setting_key.key NOT IN (
       'vat_registration_status',
       'tax_identification_number',
       'legal_entity_name',
       'registered_address',
       'state_code'
     )
  ) THEN
    RAISE EXCEPTION 'invalid_settings_key' USING ERRCODE = '22023';
  END IF;

  IF p_settings ? 'vat_registration_status'
    AND (
      pg_catalog.jsonb_typeof(p_settings -> 'vat_registration_status') <> 'string'
      OR (p_settings ->> 'vat_registration_status') NOT IN (
        'not_registered',
        'registered',
        'exempt',
        'pending'
      )
    ) THEN
    RAISE EXCEPTION 'invalid_vat_registration_status' USING ERRCODE = '22023';
  END IF;

  IF p_settings ? 'tax_identification_number'
    AND (
      pg_catalog.jsonb_typeof(p_settings -> 'tax_identification_number') NOT IN ('string', 'null')
      OR (
        pg_catalog.jsonb_typeof(p_settings -> 'tax_identification_number') = 'string'
        AND pg_catalog.length(pg_catalog.btrim(p_settings ->> 'tax_identification_number')) > 32
      )
    ) THEN
    RAISE EXCEPTION 'invalid_tax_identification_number' USING ERRCODE = '22023';
  END IF;

  IF p_settings ? 'legal_entity_name'
    AND (
      pg_catalog.jsonb_typeof(p_settings -> 'legal_entity_name') NOT IN ('string', 'null')
      OR (
        pg_catalog.jsonb_typeof(p_settings -> 'legal_entity_name') = 'string'
        AND pg_catalog.length(pg_catalog.btrim(p_settings ->> 'legal_entity_name')) > 255
      )
    ) THEN
    RAISE EXCEPTION 'invalid_legal_entity_name' USING ERRCODE = '22023';
  END IF;

  IF p_settings ? 'state_code'
    AND (
      pg_catalog.jsonb_typeof(p_settings -> 'state_code') NOT IN ('string', 'null')
      OR (
        pg_catalog.jsonb_typeof(p_settings -> 'state_code') = 'string'
        AND pg_catalog.length(pg_catalog.btrim(p_settings ->> 'state_code')) > 10
      )
    ) THEN
    RAISE EXCEPTION 'invalid_state_code' USING ERRCODE = '22023';
  END IF;

  IF p_settings ? 'registered_address'
    AND pg_catalog.jsonb_typeof(p_settings -> 'registered_address') NOT IN ('object', 'null') THEN
    RAISE EXCEPTION 'invalid_registered_address' USING ERRCODE = '22023';
  END IF;

  IF p_settings ? 'registered_address'
    AND pg_catalog.jsonb_typeof(p_settings -> 'registered_address') = 'object'
    AND EXISTS (
      SELECT 1
        FROM pg_catalog.jsonb_object_keys(p_settings -> 'registered_address') AS address_key(key)
       WHERE address_key.key NOT IN ('street', 'city', 'state', 'postal_code', 'country')
    ) THEN
    RAISE EXCEPTION 'invalid_registered_address_key' USING ERRCODE = '22023';
  END IF;

  IF p_settings ? 'registered_address'
    AND pg_catalog.jsonb_typeof(p_settings -> 'registered_address') = 'object'
    AND EXISTS (
      SELECT 1
        FROM pg_catalog.jsonb_each(p_settings -> 'registered_address') AS address_entry(key, value)
       WHERE pg_catalog.jsonb_typeof(address_entry.value) NOT IN ('string', 'null')
          OR (
            pg_catalog.jsonb_typeof(address_entry.value) = 'string'
            AND pg_catalog.length(pg_catalog.btrim(address_entry.value #>> '{}')) >
              CASE address_entry.key
                WHEN 'postal_code' THEN 32
                WHEN 'country' THEN 100
                ELSE 255
              END
          )
    ) THEN
    RAISE EXCEPTION 'invalid_registered_address_value' USING ERRCODE = '22023';
  END IF;

  UPDATE public.merchants AS m
     SET social_media = CASE
           WHEN v_should_update_social THEN (
             SELECT COALESCE(
                      pg_catalog.jsonb_object_agg(
                        social_entry.key,
                        pg_catalog.to_jsonb(
                          pg_catalog.btrim(social_entry.value #>> '{}')
                        )
                      ),
                      '{}'::jsonb
                    )
               FROM pg_catalog.jsonb_each(
                      (CASE
                         WHEN p_clear THEN '{}'::jsonb
                         ELSE COALESCE(m.social_media, '{}'::jsonb)
                       END) || p_social_media
                    ) AS social_entry(key, value)
              WHERE social_entry.key IN (
                      'twitter',
                      'facebook',
                      'instagram',
                      'tiktok',
                      'youtube',
                      'pinterest',
                      'linkedin',
                      'snapchat',
                      'github',
                      'crunchbase',
                      'wikidata',
                      'wikipedia'
                    )
                AND pg_catalog.jsonb_typeof(social_entry.value) = 'string'
                AND pg_catalog.btrim(social_entry.value #>> '{}') <> ''
           )
           ELSE m.social_media
         END,
         vat_registration_status = CASE
           WHEN p_settings ? 'vat_registration_status'
             THEN p_settings ->> 'vat_registration_status'
           ELSE m.vat_registration_status
         END,
         tax_identification_number = CASE
           WHEN p_settings ? 'tax_identification_number'
             THEN NULLIF(pg_catalog.btrim(p_settings ->> 'tax_identification_number'), '')
           ELSE m.tax_identification_number
         END,
         legal_entity_name = CASE
           WHEN p_settings ? 'legal_entity_name'
             THEN NULLIF(pg_catalog.btrim(p_settings ->> 'legal_entity_name'), '')
           ELSE m.legal_entity_name
         END,
         registered_address = CASE
           WHEN p_settings ? 'registered_address'
             THEN CASE
               WHEN p_settings -> 'registered_address' = 'null'::jsonb THEN NULL
               ELSE p_settings -> 'registered_address'
             END
           ELSE m.registered_address
         END,
         state_code = CASE
           WHEN p_settings ? 'state_code'
             THEN NULLIF(pg_catalog.btrim(p_settings ->> 'state_code'), '')
           ELSE m.state_code
         END,
         updated_at = pg_catalog.now()
   WHERE m.id = p_merchant_id
   RETURNING
     m.id,
     m.social_media,
     m.vat_registration_status,
     m.tax_identification_number,
     m.legal_entity_name,
     m.registered_address,
     m.state_code,
     m.updated_at
   INTO
     v_id,
     v_social_media,
     v_vat_registration_status,
     v_tax_identification_number,
     v_legal_entity_name,
     v_registered_address,
     v_state_code,
     v_updated_at;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'merchant_not_found' USING ERRCODE = 'P0002';
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_id,
    'social_media', v_social_media,
    'vat_registration_status', v_vat_registration_status,
    'tax_identification_number', v_tax_identification_number,
    'legal_entity_name', v_legal_entity_name,
    'registered_address', v_registered_address,
    'state_code', v_state_code,
    'updated_at', v_updated_at
  );
END;
$$;

ALTER FUNCTION public.update_merchant_social_media_internal(uuid, jsonb, boolean, jsonb)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.update_merchant_social_media_internal(uuid, jsonb, boolean, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_merchant_social_media_internal(uuid, jsonb, boolean, jsonb)
  TO service_role;

CREATE OR REPLACE FUNCTION public.update_merchant_social_media(
  p_merchant_id uuid,
  p_social_media jsonb DEFAULT '{}'::jsonb,
  p_clear boolean DEFAULT false,
  p_settings jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_user_id uuid := (SELECT auth.uid());
  v_audit_user_id uuid;
  v_actor_role text := COALESCE((SELECT auth.jwt()) ->> 'role', 'unknown');
  v_before jsonb;
  v_after jsonb;
  v_result jsonb;
  v_headers jsonb;
  v_requested_social boolean := p_clear OR p_social_media <> '{}'::jsonb;
  v_social_changed boolean := false;
  v_vat_registration_status text;
  v_tax_identification_number text;
  v_legal_entity_name text;
  v_registered_address jsonb;
  v_state_code character varying(10);
  v_updated_at timestamptz;
BEGIN
  IF p_merchant_id IS NULL THEN
    RAISE EXCEPTION 'merchant_id_required' USING ERRCODE = '22023';
  END IF;

  IF COALESCE((SELECT auth.role()), '') <> 'service_role'
    AND NOT public.check_staff_permission(
      v_actor_user_id,
      p_merchant_id,
      'settings',
      'edit'
    ) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  IF p_social_media IS NULL
    OR pg_catalog.jsonb_typeof(p_social_media) <> 'object' THEN
    RAISE EXCEPTION 'invalid_social_media_payload' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_catalog.jsonb_object_keys(p_social_media) AS social_key(key)
     WHERE social_key.key NOT IN (
       'twitter',
       'facebook',
       'instagram',
       'tiktok',
       'youtube',
       'pinterest',
       'linkedin',
       'snapchat',
       'github',
       'crunchbase',
       'wikidata',
       'wikipedia'
     )
  ) THEN
    RAISE EXCEPTION 'invalid_social_media_key' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_catalog.jsonb_each(p_social_media) AS social_entry(key, value)
     WHERE pg_catalog.jsonb_typeof(social_entry.value) NOT IN ('string', 'null')
        OR (
          pg_catalog.jsonb_typeof(social_entry.value) = 'string'
          AND pg_catalog.length(
            pg_catalog.btrim(social_entry.value #>> '{}')
          ) > 255
        )
  ) THEN
    RAISE EXCEPTION 'invalid_social_media_value' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(m.social_media, '{}'::jsonb),
         COALESCE(v_actor_user_id, m.user_id),
         m.vat_registration_status,
         m.tax_identification_number,
         m.legal_entity_name,
         m.registered_address,
         m.state_code,
         m.updated_at
    INTO v_before,
         v_audit_user_id,
         v_vat_registration_status,
         v_tax_identification_number,
         v_legal_entity_name,
         v_registered_address,
         v_state_code,
         v_updated_at
    FROM public.merchants AS m
   WHERE m.id = p_merchant_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'merchant_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_requested_social THEN
    SELECT COALESCE(
             pg_catalog.jsonb_object_agg(
               social_entry.key,
               pg_catalog.to_jsonb(
                 pg_catalog.btrim(social_entry.value #>> '{}')
               )
             ),
             '{}'::jsonb
           )
      INTO v_after
      FROM pg_catalog.jsonb_each(
             (CASE
                WHEN p_clear THEN '{}'::jsonb
                ELSE v_before
              END) || p_social_media
           ) AS social_entry(key, value)
     WHERE social_entry.key IN (
             'twitter',
             'facebook',
             'instagram',
             'tiktok',
             'youtube',
             'pinterest',
             'linkedin',
             'snapchat',
             'github',
             'crunchbase',
             'wikidata',
             'wikipedia'
           )
       AND pg_catalog.jsonb_typeof(social_entry.value) = 'string'
       AND pg_catalog.btrim(social_entry.value #>> '{}') <> '';

    v_social_changed := v_after IS DISTINCT FROM v_before;
  END IF;

  IF v_social_changed THEN
    PERFORM public.require_recent_merchant_settings_auth(false);
    PERFORM pg_catalog.set_config(
      'app.merchant_sensitive_update_authorized',
      'true',
      true
    );
  ELSIF v_requested_social AND p_settings = '{}'::jsonb THEN
    RETURN pg_catalog.jsonb_build_object(
      'id', p_merchant_id,
      'social_media', v_before,
      'vat_registration_status', v_vat_registration_status,
      'tax_identification_number', v_tax_identification_number,
      'legal_entity_name', v_legal_entity_name,
      'registered_address', v_registered_address,
      'state_code', v_state_code,
      'updated_at', v_updated_at
    );
  END IF;

  v_result := public.update_merchant_social_media_internal(
    p_merchant_id,
    CASE WHEN v_social_changed THEN p_social_media ELSE '{}'::jsonb END,
    p_clear AND v_social_changed,
    p_settings
  );

  IF v_social_changed THEN
    BEGIN
      v_headers := COALESCE(
        NULLIF(pg_catalog.current_setting('request.headers', true), '')::jsonb,
        '{}'::jsonb
      );
    EXCEPTION
      WHEN invalid_text_representation THEN
        v_headers := '{}'::jsonb;
    END;

    INSERT INTO public.audit_logs (
      user_id,
      merchant_id,
      action,
      resource_type,
      resource_id,
      changes,
      ip_address,
      user_agent,
      status
    )
    VALUES (
      v_audit_user_id,
      p_merchant_id,
      'merchant_social_media_updated',
      'merchant',
      p_merchant_id::text,
      pg_catalog.jsonb_build_object(
        'before', v_before,
        'after', COALESCE(v_result -> 'social_media', '{}'::jsonb),
        'actor', pg_catalog.jsonb_build_object(
          'role', v_actor_role,
          'user_id', v_actor_user_id
        )
      ),
      COALESCE(v_headers ->> 'x-forwarded-for', v_headers ->> 'x-real-ip'),
      v_headers ->> 'user-agent',
      'success'
    );
  END IF;

  RETURN v_result;
END;
$$;

ALTER FUNCTION public.update_merchant_social_media(uuid, jsonb, boolean, jsonb)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.update_merchant_social_media(uuid, jsonb, boolean, jsonb)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_merchant_social_media(uuid, jsonb, boolean, jsonb)
  TO authenticated, service_role;

COMMENT ON FUNCTION public.update_merchant_social_media(uuid, jsonb, boolean, jsonb) IS
  'Guarded atomic merchant settings/social update. Social authentication and audit apply only when normalized state changes.';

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
    FROM unnest(ARRAY[
      'twitter','facebook','instagram','tiktok','youtube',
      'pinterest','linkedin','snapchat',
      'github','crunchbase','wikidata','wikipedia'
    ]) AS keys(platform)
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
