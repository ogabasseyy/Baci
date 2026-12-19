-- Only run on a new disposable PostgreSQL cluster. Stub pg_cron, not the
-- park or trigger logic. Stop at the first existing fixture object.
\set ON_ERROR_STOP on
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA cron;
CREATE TABLE cron.job(jobid bigint PRIMARY KEY, jobname text UNIQUE, active boolean, command text);
INSERT INTO cron.job VALUES (1,'quiz-deadline-clock-v2',true,'SELECT private.run_quiz_deadline_clock_v2()'),(2,'other-job',true,'');
CREATE FUNCTION cron.alter_job(job_id bigint, active boolean) RETURNS void LANGUAGE sql AS
'UPDATE cron.job SET active=$2 WHERE jobid=$1';
CREATE TABLE public.quiz_events (
 id int, status text, mode text, contract_version int, backend_mode text,
 ends_at timestamptz, edge_persisted_close_at timestamptz,
 admission_settlement_version text, finalization_state text,
 results_published_at timestamptz, compliance_verified boolean,
 nlrc_permit_ref text, settings jsonb, award_finalized_at timestamptz
);
CREATE TABLE public.leaderboard_refresh_log(event_id int,refresh_reason text);
CREATE TABLE public.quiz_awards(award_source text,status text,claim_expires_at timestamptz,event_id int);
CREATE TABLE public.quiz_prize_reservations(id integer);
CREATE SCHEMA private;
CREATE TABLE private.quiz_go_live_push_events(expires_at timestamptz);
\ir ../../../../supabase/migrations/20261219043500_quiz_wake_on_work.sql
DO $$ BEGIN
 ASSERT NOT has_function_privilege('anon','quiz_wake.park_if_idle()','execute');
 ASSERT NOT has_function_privilege('authenticated','quiz_wake.park_if_idle()','execute');
 ASSERT (SELECT active FROM cron.job WHERE jobid=1);
 ASSERT quiz_wake.park_if_idle()='busy','never sleep before LISTEN';
END $$;
LISTEN baci_quiz_wake_v1;
SET ROLE baci_quiz_listener;
SELECT quiz_wake.park_if_idle();
RESET ROLE;
DO $$ BEGIN
 ASSERT NOT (SELECT active FROM cron.job WHERE jobid=1);
 ASSERT (SELECT active FROM cron.job WHERE jobid=2);
END $$;
BEGIN;
INSERT INTO public.quiz_events(status) VALUES ('scheduled');
DO $$ BEGIN
 ASSERT NOT (SELECT active FROM cron.job WHERE jobid=1),'defer marker lock until commit';
END $$;
ROLLBACK;
BEGIN;
SET CONSTRAINTS ALL IMMEDIATE;
DO $$ BEGIN
 ASSERT NOT (SELECT active FROM cron.job WHERE jobid=1),'rollback must not wake';
 INSERT INTO public.quiz_events(status) VALUES ('scheduled');
 ASSERT (SELECT active FROM cron.job WHERE jobid=1);
 ASSERT quiz_wake.park_if_idle()='busy';
 UPDATE public.quiz_events SET status='completed', contract_version=2,mode='live',finalization_state='blocked';
 ASSERT quiz_wake.park_if_idle()='busy';
 UPDATE public.quiz_events SET mode='test', backend_mode='edge_rooms',ends_at=now()-interval '2 weeks',
 admission_settlement_version='v2_edge_manifest',edge_persisted_close_at=now();
 ASSERT quiz_wake.park_if_idle()='busy','late-sealed privacy window';
 UPDATE public.quiz_events SET edge_persisted_close_at=now()-interval '8 days';
 ASSERT quiz_wake.park_if_idle()='idle';
 INSERT INTO public.quiz_awards VALUES ('ranked_product_v2','approved',now()+interval '1 hour',null);
 ASSERT (SELECT active FROM cron.job WHERE jobid=1);
 ASSERT quiz_wake.park_if_idle()='busy';
 UPDATE public.quiz_awards SET status='void';
 ASSERT quiz_wake.park_if_idle()='idle';
 INSERT INTO public.quiz_prize_reservations VALUES(1);
 ASSERT (SELECT active FROM cron.job WHERE jobid=1);
 INSERT INTO private.quiz_go_live_push_events VALUES(now()+interval '1 minute');
 ASSERT quiz_wake.park_if_idle()='busy';
 DELETE FROM private.quiz_go_live_push_events;
 ASSERT quiz_wake.park_if_idle()='idle';
END $$;

DO $$ BEGIN
 INSERT INTO public.quiz_events(id,status,contract_version,compliance_verified,nlrc_permit_ref,settings)
 VALUES (1,'completed',1,true,'fixture','{"ranked_prizes":[]}');
 ASSERT quiz_wake.park_if_idle()='busy','unfinalized legacy award';
 UPDATE public.quiz_events SET award_finalized_at=now() WHERE id=1;
 ASSERT quiz_wake.park_if_idle()='idle','finished legacy award';
 INSERT INTO public.leaderboard_refresh_log VALUES(1,'phase1a_award_finalize_stub');
 ASSERT (SELECT active FROM cron.job WHERE jobid=1);
 ASSERT quiz_wake.park_if_idle()='busy','recover legacy stub';
 INSERT INTO public.leaderboard_refresh_log VALUES(1,'cron_award_finalize_rank_winners');
 ASSERT quiz_wake.park_if_idle()='idle','recovered legacy stub';
END $$;
COMMIT;
