BEGIN;

CREATE TABLE private.quiz_go_live_push_events (
  event_id uuid PRIMARY KEY REFERENCES public.quiz_events(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL,
  mode text NOT NULL CHECK (mode IN ('test', 'live')),
  expires_at timestamptz NOT NULL
);

CREATE INDEX quiz_go_live_push_events_expiry_idx
  ON private.quiz_go_live_push_events (expires_at, event_id);

CREATE TABLE private.quiz_go_live_push_dispatches (
  event_id uuid NOT NULL REFERENCES private.quiz_go_live_push_events(event_id) ON DELETE CASCADE,
  push_token text NOT NULL,
  user_id uuid NOT NULL,
  claim_token uuid NOT NULL DEFAULT pg_catalog.gen_random_uuid() UNIQUE,
  outcome text NOT NULL DEFAULT 'dispatching'
    CHECK (outcome IN ('dispatching', 'accepted', 'rejected', 'unknown')),
  PRIMARY KEY (event_id, push_token)
);

ALTER TABLE private.quiz_go_live_push_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.quiz_go_live_push_dispatches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.quiz_go_live_push_events, private.quiz_go_live_push_dispatches
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.enqueue_quiz_go_live_push()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_expiry timestamptz;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'active' THEN
    RETURN NEW;
  END IF;

  v_expiry := LEAST(
    NEW.ends_at - pg_catalog.make_interval(secs => NEW.time_per_question_seconds),
    NEW.starts_at + interval '10 minutes'
  );
  IF NEW.starts_at <= v_now AND v_now < v_expiry AND NEW.results_published_at IS NULL THEN
    INSERT INTO private.quiz_go_live_push_events (event_id, merchant_id, mode, expires_at)
    VALUES (NEW.id, NEW.merchant_id, NEW.mode, v_expiry)
    ON CONFLICT (event_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.enqueue_quiz_go_live_push()
  FROM PUBLIC, anon, authenticated, service_role;

-- No backfill. Only new live transitions can enqueue.
CREATE TRIGGER enqueue_quiz_go_live_push
AFTER INSERT OR UPDATE OF status ON public.quiz_events
FOR EACH ROW
WHEN (NEW.contract_version = 2 AND NEW.status = 'active')
EXECUTE FUNCTION private.enqueue_quiz_go_live_push();

CREATE FUNCTION public.quiz_go_live_claim_push(p_limit integer DEFAULT 100)
RETURNS TABLE (
  event_id uuid, merchant_id uuid, user_id uuid, push_token text,
  claim_token uuid, expires_at timestamptz, event_title text
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  -- Bound cleanup independently of audience size. Keep recent reservations
  -- long enough for the worker to record an accepted ticket after expiry.
  DELETE FROM private.quiz_go_live_push_dispatches AS dispatch
  USING (
    SELECT stale.event_id, stale.push_token
    FROM private.quiz_go_live_push_events AS queued
    JOIN private.quiz_go_live_push_dispatches AS stale ON stale.event_id = queued.event_id
    WHERE queued.expires_at < pg_catalog.statement_timestamp() - interval '1 day'
    ORDER BY queued.expires_at, stale.event_id, stale.push_token
    LIMIT 1000 FOR UPDATE OF stale SKIP LOCKED
  ) AS cleanup
  WHERE dispatch.event_id = cleanup.event_id AND dispatch.push_token = cleanup.push_token;

  DELETE FROM private.quiz_go_live_push_events AS queued
  WHERE queued.event_id IN (
    SELECT stale.event_id FROM private.quiz_go_live_push_events AS stale
    WHERE stale.expires_at < pg_catalog.statement_timestamp() - interval '1 day'
      AND NOT EXISTS (
        SELECT 1 FROM private.quiz_go_live_push_dispatches AS dispatch
        WHERE dispatch.event_id = stale.event_id
      )
    ORDER BY stale.expires_at, stale.event_id
    LIMIT 100 FOR UPDATE OF stale SKIP LOCKED
  );

  RETURN QUERY
  WITH candidates AS MATERIALIZED (
    SELECT queued.event_id, token.token, token.user_id
    FROM private.quiz_go_live_push_events AS queued
    JOIN public.quiz_events AS event ON event.id = queued.event_id
      AND event.merchant_id = queued.merchant_id AND event.mode = queued.mode
    JOIN public.push_tokens AS token ON token.merchant_id = queued.merchant_id
    JOIN public.customers AS customer ON customer.merchant_id = queued.merchant_id
      AND customer.user_id = token.user_id AND customer.deleted_at IS NULL
    WHERE queued.expires_at > pg_catalog.statement_timestamp()
      AND event.status = 'active' AND event.results_published_at IS NULL
      AND event.starts_at <= pg_catalog.statement_timestamp()
      AND event.ends_at - pg_catalog.make_interval(secs => event.time_per_question_seconds)
        > pg_catalog.statement_timestamp()
      AND token.is_active IS TRUE AND token.app_type = 'storefront' AND token.user_id IS NOT NULL
      AND (
        (queued.mode = 'test' AND EXISTS (
          SELECT 1 FROM public.quiz_event_testers AS tester
          WHERE tester.event_id = queued.event_id AND tester.merchant_id = queued.merchant_id
            AND tester.user_id = token.user_id AND tester.revoked_at IS NULL
        ))
        OR
        (queued.mode = 'live' AND (
          customer.date_of_birth IS NULL OR customer.date_of_birth <=
            ((pg_catalog.statement_timestamp() AT TIME ZONE 'UTC')::date - interval '18 years')::date
        ))
      )
      AND NOT EXISTS (
        SELECT 1 FROM private.quiz_go_live_push_dispatches AS sent
        WHERE sent.event_id = queued.event_id AND sent.push_token = token.token
      )
    ORDER BY queued.expires_at, queued.event_id, token.token
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 100)
  ), claimed AS (
    INSERT INTO private.quiz_go_live_push_dispatches AS dispatch (event_id, push_token, user_id)
    SELECT candidate.event_id, candidate.token, candidate.user_id FROM candidates AS candidate
    ON CONFLICT DO NOTHING
    RETURNING dispatch.event_id, dispatch.user_id, dispatch.push_token, dispatch.claim_token
  )
  SELECT claimed.event_id, event.merchant_id, claimed.user_id, claimed.push_token,
    claimed.claim_token, LEAST(queued.expires_at,
      event.ends_at - pg_catalog.make_interval(secs => event.time_per_question_seconds)),
    event.title
  FROM claimed
  JOIN private.quiz_go_live_push_events AS queued ON queued.event_id = claimed.event_id
  JOIN public.quiz_events AS event ON event.id = claimed.event_id;
END;
$$;

-- A dispatch reservation is never released automatically. Expo cannot deduplicate
-- an ambiguous request, so a lost response may leave an undelivered push.
CREATE FUNCTION public.quiz_go_live_finish_push(
  p_claim_token uuid, p_ticket_id text, p_outcome text
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_row private.quiz_go_live_push_dispatches%ROWTYPE;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('accepted', 'rejected', 'unknown')
    OR (p_outcome = 'accepted' AND (
      NULLIF(pg_catalog.btrim(p_ticket_id), '') IS NULL OR pg_catalog.length(p_ticket_id) > 256
    )) THEN
    RAISE EXCEPTION 'invalid_quiz_push_outcome' USING ERRCODE = '22023';
  END IF;
  UPDATE private.quiz_go_live_push_dispatches
  SET outcome = p_outcome
  WHERE claim_token = p_claim_token AND outcome = 'dispatching'
  RETURNING * INTO v_row;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF p_outcome = 'accepted' THEN
    INSERT INTO public.push_notification_tickets (
      ticket_id, push_token, merchant_id, user_id, app_type, channel, notification_type
    )
    SELECT p_ticket_id, v_row.push_token, queued.merchant_id, v_row.user_id,
      'storefront', 'general', 'quiz_go_live'
    FROM private.quiz_go_live_push_events AS queued WHERE queued.event_id = v_row.event_id
    ON CONFLICT (ticket_id) DO NOTHING;
  END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.quiz_go_live_claim_push(integer),
  public.quiz_go_live_finish_push(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quiz_go_live_claim_push(integer),
  public.quiz_go_live_finish_push(uuid, text, text) TO service_role;

COMMIT;
