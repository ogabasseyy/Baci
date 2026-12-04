"""Run the stock target issuance SQL against a fresh local Unix socket."""
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import subprocess
import tempfile

from run_jumia_stock_authorized_reconciliation import (
    CATALOG, FIXTURE, HANDOFF, MIGRATION, OAUTH, OBSERVATION, SETTLEMENT_MIGRATION,
    SOURCE, STOCK_MIGRATION, TARGET_FENCE_MIGRATION, TRANSACTION_MIGRATION,
)

HERE = Path(__file__).resolve().parent
ISSUER = HERE.parent / "migrations/20261203187000_jumia_stock_target_issuance.sql"


def main():
    env = {key: value for key, value in os.environ.items() if not key.startswith("PG")}
    with tempfile.TemporaryDirectory(prefix="stock-issuance-", dir="/tmp") as socket:
        data = socket + "/db"
        subprocess.run(
            ["initdb", "-D", data, "-U", "postgres", "-A", "trust", "--no-locale", "-E", "UTF8"],
            env=env, check=True, stdout=subprocess.DEVNULL,
        )
        ctl = ["pg_ctl", "-D", data, "-w"]
        subprocess.run(
            ctl + ["start", "-l", socket + "/pg.log", "-o", f"-k {socket} -c listen_addresses=''"],
            env=env, check=True,
        )
        try:
            def sql(statement, *args, capture=False):
                return subprocess.run(
                    ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "postgres", "-d", "postgres", *args],
                    input=statement, text=True, env=env, check=True, timeout=20, capture_output=capture,
                ).stdout

            sql(FIXTURE + CATALOG)
            for migration in (MIGRATION, TRANSACTION_MIGRATION, STOCK_MIGRATION, OAUTH,
                              SETTLEMENT_MIGRATION, TARGET_FENCE_MIGRATION, SOURCE, HANDOFF, OBSERVATION):
                sql(migration.read_text())
            sql(ISSUER.read_text())
            checks = (HERE / "jumia_stock_target_issuance.sql").read_text()
            sql(checks)
            # Commit in a distinct psql session without exposing its statement
            # output to the observer. Reuse the original input only.
            proof = sql("SET test.stock_issuance_commit='on';\n" + checks, capture=True).splitlines()[-1]
            sql("""
SET plpgsql.check_asserts=on;
SELECT set_config('test.stock_issuance_replay', :'proof', false) IS NOT NULL AS stored \\gset
DO $$ DECLARE
  fixture jsonb:=current_setting('test.stock_issuance_replay')::jsonb;
  original jsonb:=fixture->'original'; alternate jsonb:=fixture->'alternate'; mapping uuid;
BEGIN
  SELECT mapping_id INTO STRICT mapping FROM jumia_stock_private.target_lookup WHERE id=(original->>'lookupId')::uuid;
  ASSERT (SELECT count(*)=1 FROM jumia_stock_private.target_issuance);
  ASSERT (SELECT count(*)=1 FROM jumia_stock_private.batch WHERE state='new');
  ASSERT jumia_stock_private.issue_stock_target_batch(original) IS NULL;
  ASSERT jumia_operational_private.now_ms() < (original->>'expiresAt')::bigint,
    'observer must see the predecessor still live';
  ASSERT jumia_stock_private.open_stock_target_lookup((original->>'observationId')::uuid,original->'scope',mapping) IS NULL,
    'same observation minted an alternative nonce after a committed lost ACK';
  ASSERT jumia_stock_private.issue_stock_target_batch(alternate) IS NULL,
    'a fresh preopened nonce minted an alternative batch while the predecessor was live';
  ASSERT (SELECT count(*)=1 FROM jumia_stock_private.batch);
  ASSERT NOT EXISTS (SELECT FROM jumia_quota_private.slots);
END $$;
SELECT 'ok - committed issuance cannot mint a new batch after discarded acknowledgment';
""", "-v", "proof=" + proof)
            with ThreadPoolExecutor(max_workers=1) as workers:
                # Stand in for the original worker at its real batch row lock;
                # no stock claim or quota call is executed by this fixture.
                original_worker = workers.submit(sql, """
SET application_name='original_stock_target_worker';
BEGIN;
SELECT id FROM jumia_stock_private.batch FOR UPDATE;
SELECT pg_sleep_until((SELECT proof_until FROM jumia_stock_private.batch) + interval '1200 milliseconds');
ROLLBACK;
""", capture=True)
                sql("""
SET plpgsql.check_asserts=on;
SELECT set_config('test.stock_issuance_replay', :'proof', false) IS NOT NULL AS stored \\gset
DO $$ DECLARE
  f jsonb:=current_setting('test.stock_issuance_replay')::jsonb;
  original_deadline timestamptz:=(SELECT proof_until FROM jumia_stock_private.batch);
  wait_until timestamptz:=clock_timestamp()+interval '1 second';
BEGIN
  LOOP
    PERFORM pg_stat_clear_snapshot();
    EXIT WHEN EXISTS(SELECT FROM pg_stat_activity WHERE application_name='original_stock_target_worker'
      AND wait_event='PgSleep');
    IF clock_timestamp()>=wait_until THEN RAISE EXCEPTION 'original worker did not hold its batch row'; END IF;
    PERFORM pg_sleep(0.005);
  END LOOP;
  PERFORM pg_sleep_until(original_deadline + interval '2 milliseconds');
  PERFORM pg_stat_clear_snapshot();
  ASSERT EXISTS(SELECT FROM pg_stat_activity WHERE application_name='original_stock_target_worker' AND wait_event='PgSleep');
  ASSERT jumia_stock_private.issue_stock_target_batch(f->'alternate') IS NULL,
    'the replacement must hold while the original batch row is locked, even after expiry';
  ASSERT (SELECT count(*)=1 AND bool_and(proof_until=original_deadline) FROM jumia_stock_private.batch),
    'denial must neither archive the predecessor nor create another batch';
END $$;
SELECT 'ok - expired source cannot be superseded while the original worker holds its row';
""", "-v", "proof=" + proof)
                original_worker.result()
            sql("""
SET plpgsql.check_asserts=on;
SELECT set_config('test.stock_issuance_replay', :'proof', false) IS NOT NULL AS stored \\gset
DO $$ DECLARE
  f jsonb:=current_setting('test.stock_issuance_replay')::jsonb;
  prior jumia_stock_private.batch%ROWTYPE; issued jsonb;
BEGIN
  SELECT * INTO STRICT prior FROM jumia_stock_private.batch WHERE proof_id=(f#>>'{original,lookupId}')::uuid;
  ASSERT prior.state='new' AND prior.attempt_id IS NULL AND prior.proof_until<=clock_timestamp();
  issued:=jumia_stock_private.issue_stock_target_batch(f->'alternate');
  ASSERT issued->>'status'='provisional' AND issued->>'batchId'<>prior.id::text;
  ASSERT (SELECT count(*)=2 FROM jumia_stock_private.batch);
  ASSERT (SELECT state='new' AND attempt_id IS NULL AND proof_until<prior.proof_until
    FROM jumia_stock_private.batch WHERE id=prior.id);
  ASSERT (SELECT expires_at=prior.proof_until FROM jumia_stock_private.source_approval WHERE batch_id=prior.id),
    'retirement must retain the original immutable source proof';
  ASSERT NOT jumia_stock_private.recheck_source_frame(prior.id);
  BEGIN
    UPDATE jumia_stock_private.batch SET proof_until=prior.proof_until WHERE id=prior.id;
    RAISE EXCEPTION 'a retired proof must never be restorable';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  ASSERT jumia_stock_private.issue_stock_target_batch(f->'alternate') IS NULL;
  ASSERT NOT EXISTS (SELECT FROM jumia_stock_private.batch_member);
  ASSERT NOT EXISTS (SELECT FROM jumia_stock_private.dispatch_receipt);
  ASSERT NOT EXISTS (SELECT FROM jumia_quota_private.slots);
END $$;
SELECT 'ok - demonstrably unsent expired source retires irreversibly before replacement';
""", "-v", "proof=" + proof)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], env=env, check=True)


if __name__ == "__main__":
    main()
