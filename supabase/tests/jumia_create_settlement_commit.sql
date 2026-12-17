-- Explicitly opt in on a NEW disposable replay database only. This test
-- intentionally commits synthetic R2/R3 state and the real R4 admission.
-- Do not register this entry in the normal rollback-only replay registry.
\if :{?jumia_create_disposable}
\else
\set jumia_create_disposable false
\endif
\if :jumia_create_disposable
\else
DO $$ BEGIN RAISE EXCEPTION 'Dispatch transaction-boundary check requires an explicitly opted-in disposable database'; END $$;
\quit
\endif

BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL synchronous_commit='on';
\ir jumia_create_claim_fixture.inc.sql
\ir jumia_create_settlement_attempt.inc.sql
CREATE TEMP TABLE committed_settlement_observation(frame jsonb, feed uuid) ON COMMIT PRESERVE ROWS;
DO $precommit$
DECLARE frame jsonb; feed uuid:=gen_random_uuid();
BEGIN
  frame:=pg_temp.settlement_prepare_attempt(gen_random_uuid());
  ASSERT jumia_create_private.commit_create_attempt(frame)->>'status'='provisional','actual Task 41 admission is provisional';
  ASSERT NOT jumia_create_private.record_create_receipt(frame,feed),'uncommitted admission cannot acquire a receipt';
  INSERT INTO pg_temp.committed_settlement_observation VALUES(frame,feed);
END $precommit$;
COMMIT;
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL synchronous_commit='on';
DO $aftercommit$
DECLARE o record; a uuid;
BEGIN
  SELECT * INTO STRICT o FROM pg_temp.committed_settlement_observation;
  a:=(o.frame->>'attemptId')::uuid;
  ASSERT jumia_create_private.record_create_receipt(o.frame,o.feed),'prior committed original attempt accepts its receipt';
  ASSERT jumia_create_private.record_create_receipt(o.frame,o.feed),'committed original receipt can be recorded idempotently';
  ASSERT jumia_create_private.load_create_settlement(a)->>'feedId'=o.feed::text,'only the committed attempt and receipt can load';
  ASSERT jumia_create_private.commit_create_attempt(o.frame) IS NULL,'receipt cannot reopen the original attempt';
END $aftercommit$;
ROLLBACK;
