-- No job is paused by this migration. Only a connected, listening finalizer
-- can request sleep. All tenants share the same clock and payload-free wake.
BEGIN;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='baci_quiz_listener') THEN
    CREATE ROLE baci_quiz_listener NOLOGIN NOINHERIT NOBYPASSRLS;
  ELSIF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname='baci_quiz_listener'
      AND (r.rolsuper OR r.rolinherit OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
           OR r.rolbypassrls OR r.rolcanlogin OR EXISTS (
             SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid OR m.roleid=r.oid))
  ) THEN
    RAISE EXCEPTION 'Unexpected pre-existing quiz listener role';
  END IF;
END $$;
CREATE SCHEMA quiz_wake;
REVOKE ALL ON SCHEMA quiz_wake FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA quiz_wake TO baci_quiz_listener;

CREATE TABLE quiz_wake.parked (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  job_id bigint
);
INSERT INTO quiz_wake.parked DEFAULT VALUES;
ALTER TABLE quiz_wake.parked ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON quiz_wake.parked FROM PUBLIC, anon, authenticated, service_role, baci_quiz_listener;

CREATE FUNCTION quiz_wake.park_if_idle() RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  clock_id bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_listening_channels() AS c(channel)
                 WHERE c.channel = 'baci_quiz_wake_v1')
     OR current_setting('transaction_isolation') <> 'read committed'
     OR NOT pg_catalog.pg_try_advisory_xact_lock(20461219, 435)
  THEN RETURN 'busy'; END IF;

  -- Writers hold the shared lock through commit. These separate READ COMMITTED
  -- statements see any transaction that completed before we acquired it.
  IF EXISTS (
    SELECT 1 FROM public.quiz_events e
    WHERE e.status NOT IN ('draft','completed','cancelled')
       OR (e.status = 'completed' AND e.contract_version = 2 AND e.mode = 'live'
           AND e.finalization_state IN ('pending','blocked') AND e.results_published_at IS NULL)
       OR (e.status = 'completed' AND e.contract_version = 1 AND e.compliance_verified
           AND (e.award_finalized_at IS NULL OR (
             EXISTS (SELECT 1 FROM public.leaderboard_refresh_log l WHERE l.event_id=e.id
                     AND l.refresh_reason='phase1a_award_finalize_stub')
             AND NOT EXISTS (SELECT 1 FROM public.quiz_awards a WHERE a.event_id=e.id)
             AND NOT EXISTS (SELECT 1 FROM public.leaderboard_refresh_log l WHERE l.event_id=e.id
                             AND l.refresh_reason='cron_award_finalize_rank_winners')
           ))
           AND NULLIF(btrim(e.nlrc_permit_ref),'') IS NOT NULL
           AND e.settings ?| ARRAY['ranked_prizes','ranked_winner_count','grand_prize_amount','cash_prize_amount'])
       OR (e.status IN ('completed','cancelled') AND (
         (e.contract_version = 2 AND e.ends_at >= now() - interval '15 minutes')
         OR (e.backend_mode = 'edge_rooms' AND (
           e.ends_at >= now() - interval '7 days'
           OR (e.admission_settlement_version = 'v2_edge_manifest'
               AND e.edge_persisted_close_at >= now() - interval '7 days')
         ))
       ))
  ) OR EXISTS (
    SELECT 1 FROM public.quiz_awards
    WHERE award_source = 'ranked_product_v2' AND status IN ('pending','approved')
      AND claim_expires_at IS NOT NULL
  ) OR EXISTS (
    SELECT 1 FROM private.quiz_go_live_push_events WHERE expires_at > now()
  ) THEN RETURN 'busy'; END IF;

  IF pg_catalog.to_regclass('cron.job') IS NULL THEN RETURN 'busy'; END IF;
  SELECT jobid INTO clock_id FROM cron.job
    WHERE jobname = 'quiz-deadline-clock-v2' AND command = 'SELECT private.run_quiz_deadline_clock_v2()'
      AND active;
  IF clock_id IS NOT NULL THEN
    PERFORM cron.alter_job(clock_id, active := false);
    UPDATE quiz_wake.parked SET job_id = clock_id WHERE singleton;
  ELSIF NOT EXISTS (SELECT 1 FROM quiz_wake.parked p JOIN cron.job j ON j.jobid=p.job_id
    WHERE j.jobname='quiz-deadline-clock-v2' AND NOT j.active
      AND j.command='SELECT private.run_quiz_deadline_clock_v2()')
  THEN RETURN 'busy'; END IF;
  RETURN 'idle';
END $$;
REVOKE ALL ON FUNCTION quiz_wake.park_if_idle() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION quiz_wake.park_if_idle() TO baci_quiz_listener;

CREATE FUNCTION quiz_wake.resume_after_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  clock_id bigint;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(20461219, 435);
  -- A writer with an older repeatable snapshot must serialize or retry,
  -- never silently commit past a newly parked clock.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    PERFORM 1 FROM quiz_wake.parked WHERE singleton FOR UPDATE;
  END IF;
  IF EXISTS (SELECT 1 FROM quiz_wake.parked WHERE job_id IS NOT NULL) THEN
    SELECT job_id INTO clock_id FROM quiz_wake.parked WHERE singleton FOR UPDATE;
    UPDATE quiz_wake.parked SET job_id = NULL WHERE singleton AND job_id IS NOT NULL;
    IF clock_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM cron.job WHERE jobid=clock_id AND jobname='quiz-deadline-clock-v2'
        AND command='SELECT private.run_quiz_deadline_clock_v2()' AND NOT active
    ) THEN
      PERFORM cron.alter_job(clock_id, active := true);
    END IF;
  END IF;
  PERFORM pg_catalog.pg_notify('baci_quiz_wake_v1','');
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION quiz_wake.resume_after_write() FROM PUBLIC, anon, authenticated, service_role, baci_quiz_listener;

-- Finish multi-event writes before taking the singleton lock. The wake,
-- marker and pg_cron change are still atomic with the transaction.
CREATE CONSTRAINT TRIGGER quiz_wake_on_event AFTER INSERT OR UPDATE OR DELETE ON public.quiz_events
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION quiz_wake.resume_after_write();
CREATE CONSTRAINT TRIGGER quiz_wake_on_award AFTER INSERT OR UPDATE OR DELETE ON public.quiz_awards
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION quiz_wake.resume_after_write();
CREATE CONSTRAINT TRIGGER quiz_wake_on_reservation AFTER INSERT OR UPDATE OR DELETE ON public.quiz_prize_reservations
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION quiz_wake.resume_after_write();
CREATE CONSTRAINT TRIGGER quiz_wake_on_push AFTER INSERT OR UPDATE OR DELETE ON private.quiz_go_live_push_events
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION quiz_wake.resume_after_write();
CREATE CONSTRAINT TRIGGER quiz_wake_on_legacy_recovery AFTER INSERT OR UPDATE OR DELETE ON public.leaderboard_refresh_log
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION quiz_wake.resume_after_write();
COMMIT;
