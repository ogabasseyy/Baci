-- Append-only: SECURITY INVOKER SQL helpers for the bounded brand authority
-- eligibility pool RPC (slug normalization parity and key-spec serialization).

CREATE OR REPLACE FUNCTION public.normalize_brand_authority_slug_v1(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT pg_catalog.btrim(
    pg_catalog.regexp_replace(
      pg_catalog.regexp_replace(
        pg_catalog.regexp_replace(
          pg_catalog.lower(pg_catalog.btrim(p_value)),
          '[[:space:]]+', '-', 'g'
        ),
        '[^a-z0-9_-]+', '', 'g'
      ),
      '-{2,}', '-', 'g'
    ),
    '-'
  );
$$;

REVOKE ALL ON FUNCTION public.normalize_brand_authority_slug_v1(text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.normalize_brand_authority_slug_v1(text)
  TO anon, authenticated;

COMMENT ON FUNCTION public.normalize_brand_authority_slug_v1(text) IS
  'Normalizes category labels and slugs with storefront generateSlug parity for brand authority pool matching.';

CREATE OR REPLACE FUNCTION public.serialize_brand_authority_key_specs_v1(
  p_specs public.product_key_specs
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_specs IS NULL OR p_specs.product_id IS NULL THEN NULL::jsonb
    ELSE pg_catalog.jsonb_strip_nulls(
      pg_catalog.jsonb_build_object(
        'created_at', p_specs.created_at,
        'screen_size_inches', p_specs.screen_size_inches,
        'refresh_rate_hz', p_specs.refresh_rate_hz,
        'chipset', p_specs.chipset,
        'ram_gb', p_specs.ram_gb,
        'storage_gb', p_specs.storage_gb,
        'main_camera_mp', p_specs.main_camera_mp,
        'battery_mah', p_specs.battery_mah,
        'charging_watt', p_specs.charging_watt,
        'has_5g', p_specs.has_5g,
        'android_version', p_specs.android_version,
        'network_technology', p_specs.network_technology,
        'sim_type', p_specs.sim_type,
        'has_nfc', p_specs.has_nfc,
        'wifi_bands', p_specs.wifi_bands,
        'bluetooth_version', p_specs.bluetooth_version,
        'usb_type', p_specs.usb_type,
        'has_usb_otg', p_specs.has_usb_otg,
        'positioning', p_specs.positioning,
        'has_fm_radio', p_specs.has_fm_radio,
        'dimensions_mm', p_specs.dimensions_mm,
        'weight_g', p_specs.weight_g,
        'build_materials', p_specs.build_materials,
        'ip_rating', p_specs.ip_rating,
        'display_type', p_specs.display_type,
        'display_resolution', p_specs.display_resolution,
        'display_ppi', p_specs.display_ppi,
        'display_protection', p_specs.display_protection,
        'display_peak_brightness', p_specs.display_peak_brightness
      )
      || pg_catalog.jsonb_build_object(
        'front_camera_mp', p_specs.front_camera_mp,
        'front_camera_features', p_specs.front_camera_features,
        'front_camera_video', p_specs.front_camera_video,
        'rear_camera_features', p_specs.rear_camera_features,
        'rear_camera_video', p_specs.rear_camera_video,
        'has_dual_camera', p_specs.has_dual_camera,
        'has_triple_camera', p_specs.has_triple_camera,
        'has_quad_camera', p_specs.has_quad_camera,
        'has_stereo_speakers', p_specs.has_stereo_speakers,
        'has_headphone_jack', p_specs.has_headphone_jack,
        'fingerprint_type', p_specs.fingerprint_type,
        'sensors', p_specs.sensors,
        'battery_removable', p_specs.battery_removable,
        'has_wireless_charging', p_specs.has_wireless_charging,
        'wireless_charging_watt', p_specs.wireless_charging_watt,
        'has_reverse_charging', p_specs.has_reverse_charging,
        'cpu_cores', p_specs.cpu_cores,
        'gpu', p_specs.gpu,
        'has_card_slot', p_specs.has_card_slot,
        'card_slot_type', p_specs.card_slot_type,
        'available_colors', p_specs.available_colors,
        'model_numbers', p_specs.model_numbers,
        'announced_date', p_specs.announced_date,
        'release_date', p_specs.release_date,
        'camera_score', p_specs.camera_score,
        'battery_score', p_specs.battery_score,
        'gaming_score', p_specs.gaming_score,
        'recommended_for', p_specs.recommended_for,
        'has_ois', p_specs.has_ois
      )
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.serialize_brand_authority_key_specs_v1(public.product_key_specs)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.serialize_brand_authority_key_specs_v1(public.product_key_specs)
  TO anon, authenticated;

COMMENT ON FUNCTION public.serialize_brand_authority_key_specs_v1(public.product_key_specs) IS
  'Serializes explicit storefront product_key_specs columns with nulls stripped for brand authority eligibility pools.';
