-- An activation uses a merchant session. Project only data the edge schedule
-- needs without granting direct SELECT on the regulated event columns.
CREATE FUNCTION public.get_merchant_quiz_edge_schedule_v2(p_merchant_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_slug text;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;
  IF public.check_staff_permission(
    v_actor_id, p_merchant_id, 'marketing', 'edit'
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  SELECT merchant.slug INTO STRICT v_slug
  FROM public.merchants AS merchant WHERE merchant.id = p_merchant_id;

  RETURN (
    WITH eligible AS MATERIALIZED (
      SELECT event.*
      FROM public.quiz_events AS event
      WHERE event.merchant_id = p_merchant_id
        AND event.contract_version = 2
        AND event.status IN ('scheduled', 'active', 'completed')
      ORDER BY event.starts_at DESC NULLS LAST, event.id
      LIMIT 201
    ), snapshot_rows AS (
      SELECT * FROM eligible ORDER BY starts_at DESC NULLS LAST, id LIMIT 200
    )
    SELECT pg_catalog.jsonb_build_object(
      'merchantSlug', v_slug,
      'hasActiveTestEvents', (SELECT pg_catalog.count(*) > 200 FROM eligible)
        OR EXISTS (
          SELECT 1 FROM snapshot_rows
          WHERE mode = 'test' AND status IN ('scheduled', 'active')
        ),
      'events', COALESCE(
        (
          SELECT pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'contractVersion', 2,
              'endsAt', event.ends_at,
              'id', event.id,
              'liveWindowSeconds', event.live_window_seconds,
              'maxAttempts', event.max_attempts,
              'maximumPlaySeconds', event.maximum_play_seconds,
              'mode', event.mode,
              'prizeName', NULLIF(pg_catalog.btrim(event.settings->>'prize_name'), ''),
              'prizeProduct', pg_catalog.jsonb_build_object(
                'condition', NULLIF(pg_catalog.btrim(event.settings->>'prize_product_condition'), ''),
                'id', NULLIF(pg_catalog.btrim(event.settings->>'prize_product_id'), ''),
                'imageUrl', NULLIF(pg_catalog.btrim(event.settings->>'prize_product_image_url'), ''),
                'name', NULLIF(pg_catalog.btrim(event.settings->>'prize_product_name'), ''),
                'variantId', NULLIF(pg_catalog.btrim(event.settings->>'prize_variant_id'), '')
              ),
              'questionCount', event.question_count,
              'resultsPublishedAt', event.results_published_at,
              'rulesVersion', event.rules_version,
              'startsAt', event.starts_at,
              'status', CASE
                WHEN event.ends_at <= pg_catalog.now() AND event.results_published_at IS NULL
                THEN 'finalizing'
                ELSE event.status
              END,
              'timePerQuestionSeconds', event.time_per_question_seconds,
              'timeZone', event.time_zone,
              'title', event.title
            )
            || CASE WHEN event.backend_mode IN ('postgres', 'edge_rooms')
                    THEN pg_catalog.jsonb_build_object('backendMode', event.backend_mode)
                    ELSE '{}'::jsonb END
            || CASE WHEN event.edge_admission_enabled IS TRUE
                    THEN '{"edgeAdmissionEnabled":true}'::jsonb
                    ELSE '{}'::jsonb END
            ORDER BY event.starts_at DESC NULLS LAST, event.id
          )
          FROM snapshot_rows AS event
          WHERE event.mode = 'live'
            AND private.quiz_live_prize_regulatory_ready_v2(event.id)
        ),
        '[]'::jsonb
      )
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_merchant_quiz_edge_schedule_v2(uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_merchant_quiz_edge_schedule_v2(uuid)
  TO authenticated;
