"""Run only against a fresh socket-only cluster. Requires local PostgreSQL tools."""
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import subprocess
import tempfile
import time

HERE = Path(__file__).resolve().parent
MIGRATION = HERE.parent / "migrations/20261203033941_jumia_request_quota.sql"
TRANSACTION_MIGRATION = HERE.parent / "migrations/20261203170000_jumia_shared_quota_transaction.sql"
STOCK_MIGRATION = HERE.parent / "migrations/20261203171000_jumia_stock_atomic_attempt.sql"
SETTLEMENT_MIGRATION = HERE.parent / "migrations/20261203174000_jumia_stock_feed_settlement.sql"
TARGET_FENCE_MIGRATION = HERE.parent / "migrations/20261203175000_jumia_stock_remote_target_fence.sql"
FIXTURE = """
CREATE ROLE authenticator NOINHERIT;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE ROLE jumia_credential_loader;
CREATE TABLE public.jumia_authorizations(id uuid);
CREATE TABLE public.jumia_product_export_batches(id uuid);
CREATE TABLE public.jumia_product_export_batch_items(id uuid);
CREATE TABLE public.jumia_product_export_batch_feeds(id uuid);
CREATE FUNCTION public.load_jumia_authorization_credentials(uuid,uuid)
RETURNS void LANGUAGE sql AS 'SELECT NULL::void';
REVOKE ALL ON FUNCTION public.load_jumia_authorization_credentials(uuid,uuid) FROM PUBLIC;
ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES GRANT ALL ON TABLES TO anon, authenticated, service_role;
"""
CALL = """
SET ROLE jumia_quota_reserver;
DO $$ DECLARE n bigint := floor(extract(epoch FROM clock_timestamp()));
BEGIN
  PERFORM set_config('request.jwt.claims',jsonb_build_object(
    'role','jumia_quota_reserver','jumia_quota_context','server-quota-reserve',
    'iat',n,'exp',n+15,'jti',gen_random_uuid())::text,false);
END $$;
SELECT public.reserve_jumia_request_slot()->>'granted';
"""
PRIVATE_CALL = """
SELECT jumia_quota_private.take_slot(gen_random_uuid(),n,n+15)::text
FROM (SELECT floor(extract(epoch FROM clock_timestamp())) AS n) clock;
"""


def expiry_under_lock(sql, pool):
    # Align both sessions to one integer NumericDate. Enter the RPC 90 ms
    # before expiry, within its 200 ms lock timeout. Prove actual blocking
    # while valid and actual release after expiry, not just elapsed sleep.
    expiry = int(sql("""TRUNCATE jumia_quota_private.slots;
        SELECT floor(extract(epoch FROM clock_timestamp()))::bigint + 2"""))
    holder = pool.submit(sql, f"""BEGIN;
        SELECT FROM jumia_quota_private.bucket FOR UPDATE;
        DO $$ BEGIN
          LOOP
            PERFORM pg_stat_clear_snapshot();
            EXIT WHEN EXISTS (SELECT FROM pg_stat_activity
              WHERE application_name='expiring_reservation'
                AND pg_backend_pid() = ANY(pg_blocking_pids(pid)));
            IF clock_timestamp() >= to_timestamp({expiry}) THEN
              RAISE EXCEPTION 'reservation did not block before expiry';
            END IF;
            PERFORM pg_sleep(0.002);
          END LOOP;
          ASSERT clock_timestamp() < to_timestamp({expiry}), 'already expired at lock wait';
          PERFORM pg_sleep_until(to_timestamp({expiry}));
          ASSERT clock_timestamp() >= to_timestamp({expiry});
        END $$;
        COMMIT""")
    decision = sql(f"""
        SET application_name='expiring_reservation';
        SET SESSION AUTHORIZATION authenticator;
        SET ROLE jumia_quota_reserver;
        DO $$ BEGIN
          ASSERT current_user = 'jumia_quota_reserver';
          PERFORM set_config('request.jwt.claims',jsonb_build_object(
            'role','jumia_quota_reserver','jumia_quota_context','server-quota-reserve',
            'iat',{expiry}-3,'exp',{expiry},'jti',gen_random_uuid())::text,false);
          PERFORM pg_sleep_until(to_timestamp({expiry}) - interval '90 ms');
        END $$;
        SELECT public.reserve_jumia_request_slot()""")
    holder.result()
    assert decision == '{"granted": false}', decision
    assert sql("SELECT count(*) FROM jumia_quota_private.slots") == "0"
    print("Authenticator switched role; token valid while blocked, denied uncharged after expiry")


def test(sql):
    sql(FIXTURE)
    sql(MIGRATION.read_text())
    sql(TRANSACTION_MIGRATION.read_text())
    print(sql(HERE.joinpath("jumia_request_quota.sql").read_text()))
    with ThreadPoolExecutor(max_workers=6) as pool:
        def race(expected):
            decisions = sorted(pool.map(sql, [CALL] * 5))
            assert decisions == sorted(expected), decisions

        race(["true"] * 4 + ["false"])
        sql("TRUNCATE jumia_quota_private.slots")
        mixed = sorted(pool.map(sql, [CALL, PRIVATE_CALL, CALL, PRIVATE_CALL, CALL]))
        assert mixed == sorted(["true"] * 4 + ["false"]), mixed
        print("Public RPC and private transaction callers contend for the same four short-window slots")
        sql("""TRUNCATE jumia_quota_private.slots;
            INSERT INTO jumia_quota_private.slots
            SELECT gen_random_uuid(),clock_timestamp()-interval '10 seconds'
            FROM generate_series(1,199)""")
        race(["true"] + ["false"] * 4)
        print("Independent connections: 4/5 second, 1/5 final minute slot")
        sql("TRUNCATE jumia_quota_private.slots; CREATE TABLE marker(t timestamptz)")
        holder = pool.submit(sql, """BEGIN;
            SET application_name='quota_lock_fixture';
            SELECT FROM jumia_quota_private.bucket FOR UPDATE;
            DO $$ BEGIN
              FOR i IN 1..500 LOOP
                PERFORM pg_stat_clear_snapshot();
                IF EXISTS (SELECT FROM pg_stat_activity
                    WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))) THEN
                  RETURN;
                END IF;
                PERFORM pg_sleep(0.005);
              END LOOP;
              RAISE EXCEPTION 'no competing reservation blocked';
            END $$;
            INSERT INTO marker VALUES(clock_timestamp());
            COMMIT""")
        for _ in range(50):
            if sql("""SELECT 1 FROM pg_stat_activity WHERE
                application_name='quota_lock_fixture' AND wait_event='PgSleep'"""):
                break
            time.sleep(0.005)
        else:
            raise RuntimeError("lock fixture did not start")
        assert sql(CALL) == "true"
        holder.result()
        assert sql("""SELECT admitted_at >= t FROM jumia_quota_private.slots
            CROSS JOIN marker""") == "t"
        print("Admission timestamp follows lock wait")
        expiry_under_lock(sql, pool)


def seed_stock_batch(sql, proof_until):
    # proof_until is a fixed fixture expression, never external input.
    return sql(f"""
      INSERT INTO jumia_stock_private.batch(id,lease_id,proof_id,lease_until,proof_until,environment,merchant_id,
        integration_id,shop_id,marketplace_key,connection_type,credential_revision,payload_sha256)
      SELECT gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),clock_timestamp()+interval '30 seconds',
        deadline,'production',gen_random_uuid(),
        gen_random_uuid(),gen_random_uuid(),'jumia-ng','self_authorization',1,sha256('other synthetic payload'::bytea)
      FROM (SELECT {proof_until} AS deadline) fixture
      RETURNING concat_ws(',',id,lease_id,proof_id,extract(epoch FROM proof_until)::bigint)
    """).split(',')


def test_stock_attempt(sql):
    """Seed only private fixtures; no public stock authorizer exists yet."""
    sql(STOCK_MIGRATION.read_text())
    sql(SETTLEMENT_MIGRATION.read_text())
    sql(TARGET_FENCE_MIGRATION.read_text())
    print(sql(HERE.joinpath("jumia_stock_atomic_attempt.sql").read_text()))
    sql("TRUNCATE jumia_quota_private.slots")
    batch, lease, proof, _ = seed_stock_batch(sql, "clock_timestamp()+interval '29 seconds'")
    attempt = f"""
      SELECT (jumia_stock_private.claim_attempt('{batch}','{lease}','{proof}',gen_random_uuid(),n,n+15)
        IS NOT NULL)::text
      FROM (SELECT floor(extract(epoch FROM clock_timestamp())) AS n) clock
    """
    with ThreadPoolExecutor(max_workers=5) as pool:
        decisions = sorted(pool.map(sql, [attempt] * 5))
    assert decisions == ["false"] * 4 + ["true"], decisions
    assert sql("SELECT count(*) FROM jumia_quota_private.slots") == "1"
    assert sql(f"SELECT state FROM jumia_stock_private.batch WHERE id='{batch}'") == "unknown"
    print("Independent stock claimers: exactly one durable attempt and one shared slot")

    sql("TRUNCATE jumia_quota_private.slots")
    batch, lease, proof, cutoff = seed_stock_batch(
        sql, "to_timestamp(floor(extract(epoch FROM clock_timestamp()))+2)"
    )
    with ThreadPoolExecutor(max_workers=2) as pool:
        holder = pool.submit(sql, f"""BEGIN;
            SELECT FROM jumia_quota_private.bucket FOR UPDATE;
            DO $$ BEGIN
              LOOP
                PERFORM pg_stat_clear_snapshot();
                EXIT WHEN EXISTS (SELECT FROM pg_stat_activity
                  WHERE application_name='stock_expiring_proof'
                    AND pg_backend_pid() = ANY(pg_blocking_pids(pid)));
                IF clock_timestamp()>=to_timestamp({cutoff}) THEN
                  RAISE EXCEPTION 'stock claim did not wait on shared quota before proof expiry';
                END IF;
                PERFORM pg_sleep(0.002);
              END LOOP;
              PERFORM pg_sleep_until(to_timestamp({cutoff}));
            END $$;
            COMMIT""")
        response = sql(f"""
            SET application_name='stock_expiring_proof';
            SELECT pg_sleep_until(to_timestamp({cutoff})-interval '90 milliseconds');
            SELECT (jumia_stock_private.claim_attempt('{batch}','{lease}','{proof}',gen_random_uuid(),n,n+15)
              IS NOT NULL)::text
            FROM (SELECT floor(extract(epoch FROM clock_timestamp())) AS n) clock
        """)
        holder.result()
    assert response == "false", response
    assert sql("SELECT count(*) FROM jumia_quota_private.slots") == "0"
    assert sql(f"SELECT state FROM jumia_stock_private.batch WHERE id='{batch}'") == "new"
    print("Stock proof expired during shared quota contention; provisional slot and claim did not commit")


def main():
    if not __debug__:
        raise RuntimeError("Run without Python optimization so assertions are enabled")
    env = {k: v for k, v in os.environ.items() if not k.startswith("PG")}
    with tempfile.TemporaryDirectory(prefix="jumia-", dir="/tmp") as socket:
        data = socket + "/db"
        subprocess.run(["initdb", "-D", data, "-U", "postgres", "-A", "trust",
                        "--no-locale", "-E", "UTF8"], check=True, env=env,
                       stdout=subprocess.DEVNULL)
        ctl = ["pg_ctl", "-D", data, "-w"]
        subprocess.run(ctl + ["start", "-l", socket + "/postgres.log",
                             "-o", f"-k {socket} -c listen_addresses=''"],
                       check=True, env=env)
        try:
            def sql(statement):
                return subprocess.check_output(
                    ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket,
                     "-U", "postgres", "-d", "postgres"], input=statement,
                    text=True, env=env, timeout=10).strip()
            test(sql)
            test_stock_attempt(sql)
            print(sql(HERE.joinpath("jumia_stock_feed_settlement.sql").read_text()))
            print(sql(HERE.joinpath("jumia_stock_remote_target_fence.sql").read_text()))
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env)


if __name__ == "__main__":
    main()
