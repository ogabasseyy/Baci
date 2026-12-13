"""Run the operational OAuth SQL contract on a new Unix-socket-only cluster."""

import argparse
import os
from pathlib import Path
import select
import subprocess
import tempfile


HERE = Path(__file__).resolve().parent
MIGRATION = HERE.parent / "migrations/20261203172000_jumia_operational_oauth_family.sql"
CONTRACT = HERE / "jumia_operational_oauth_family.sql"


def line(session):
    if not select.select([session.stdout], [], [], 5)[0]:
        session.kill()
        raise RuntimeError("session did not acknowledge its open transaction")
    return session.stdout.readline().strip()


def send(session, statement):
    session.stdin.write(statement + "\n")
    session.stdin.flush()


def query(session, statement):
    send(session, statement)
    return line(session)


def finish(session, disposition):
    send(session, disposition)
    session.stdin.close()
    assert session.wait(timeout=5) == 0


def assert_no_snapshot_read(session, statement):
    stdout, stderr = session.communicate(statement + "\n", timeout=5)
    assert (session.returncode, stdout.strip()) == (0, "t") or (
        session.returncode != 0 and not stdout.strip() and "40001" in stderr
    ), (stdout, stderr)


def race_migrations(sql, psql, env):
    # Only opaque toy bytes. Always use the production SQL entry points.
    m = "00000000-0000-4000-8000-000000000001"
    e = "00000000-0000-4000-8000-000000000002"
    f = "00000000-0000-4000-8000-000000000003"
    i1 = "00000000-0000-4000-8000-000000000004"
    i2 = "00000000-0000-4000-8000-000000000005"
    s1 = "00000000-0000-4000-8000-000000000006"
    s2 = "00000000-0000-4000-8000-000000000007"
    binding = "sha256('synthetic-client'::bytea)"
    envelope = "sha256('synthetic-envelope'::bytea)"
    enrolled = sql(f"""
        INSERT INTO public.merchants(id) VALUES('{m}');
        INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,is_active,connection_method)
          VALUES ('{i1}','{m}','jumia','{s1}',true,'oauth'),('{i2}','{m}','jumia','{s2}',true,'oauth');
        INSERT INTO jumia_oauth_private.verified_exchange(
          id,family_id,merchant_id,environment,client_binding,shop_count,sealed_sha256,verified_at,expires_at,token_expires_at
        ) SELECT '{e}','{f}','{m}','production',{binding},2,sha256({envelope}),t,t+interval '25 seconds',t+interval '1 hour'
          FROM (SELECT clock_timestamp() t) clock;
        INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id)
          VALUES ('{e}','{i1}','{s1}'),('{e}','{i2}','{s2}');
        SELECT jumia_oauth_private.enroll_family('{e}','{m}','production',{binding},{envelope});
    """)
    assert enrolled == f, enrolled

    def claim(integration, shop, revision=1):
        return f"""SELECT count(*) FROM jumia_oauth_private.claim_refresh(
          '{f}','{m}','production',{binding},'{integration}','{shop}',{revision},clock_timestamp()+interval '20 seconds');"""

    def read(integration, shop, revision):
        return f"""SELECT jumia_oauth_private.read_credential(
          '{f}','{m}','production',{binding},'{integration}','{shop}',{revision}) IS NULL;"""

    # The full schema has unrelated FK references, so exercise truncation
    # only against this disposable socket fixture, then roll it all back.
    assert sql(f"""
        BEGIN;
        SET LOCAL ROLE service_role;
        TRUNCATE public.marketplace_integrations;
        INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,is_active,connection_method)
          VALUES ('{i1}','{m}','jumia','{s1}',true,'oauth'),('{i2}','{m}','jumia','{s2}',true,'oauth');
        RESET ROLE;
        {read(i1, s1, 1)}
        ROLLBACK;
    """) == "t"
    assert sql(read(i1, s1, 1)) == "f"

    # Pin a pre-claim snapshot without locking the family, then keep the
    # winner's actual transaction open until the sibling has tried to claim
    # in a different connection. No provider transport is involved.
    with subprocess.Popen(psql + ["-v", "VERBOSITY=verbose"], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, text=True) as reader:
        assert query(reader, f"""BEGIN ISOLATION LEVEL REPEATABLE READ;
            SELECT count(*) FROM jumia_oauth_private.family WHERE id='{f}' AND pending_claim_id IS NULL;""") == "1"
        with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              env=env, text=True) as winner:
            assert query(winner, "BEGIN;\n" + claim(i1, s1)) == "1"
            assert sql(claim(i2, s2)) == "0", "sibling obtained authority while first claim was uncommitted"
            finish(winner, "COMMIT;")
        assert_no_snapshot_read(reader, read(i2, s2, 1))
    assert sql(claim(i2, s2)) == "0", "sibling obtained authority after commit"
    assert sql(claim(i1, s1)) == "0", "lost acknowledgement permitted a retry"
    assert sql(f"""SELECT count(*) FROM jumia_oauth_private.refresh_attempt
        WHERE family_id='{f}' AND revision=1 AND confirmed_at IS NULL;""") == "1"
    print("Independent shop sessions: one committed claim; no retry, lost-ack replay or stale-snapshot read")

    next_envelope = "sha256('synthetic-next-envelope'::bytea)"
    assert sql(f"""
        INSERT INTO jumia_oauth_private.verified_refresh(claim_id,sealed_sha256,verified_at,token_expires_at)
          SELECT claim_id,sha256({next_envelope}),clock_timestamp(),clock_timestamp()+interval '1 hour'
          FROM jumia_oauth_private.refresh_attempt WHERE family_id='{f}' AND revision=1;
        SELECT jumia_oauth_private.confirm_refresh('{f}','{m}','production',{binding},'{i1}','{s1}',1,
          claim_id,{next_envelope}) FROM jumia_oauth_private.refresh_attempt WHERE family_id='{f}' AND revision=1;
    """) == "2"
    assert sql(read(i1, s1, 2)) == "f"
    legacy_update = f"""BEGIN; SET LOCAL ROLE service_role; SET LOCAL application_name='legacy_oauth_fixture';
        UPDATE public.marketplace_integrations SET refresh_token=refresh_token WHERE id='{i2}' RETURNING id;"""
    with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env, text=True) as writer:
        assert query(writer, legacy_update) == i2
        assert sql(read(i1, s1, 2)) == "t", "sibling credential leaked while legacy epoch update held a lock"
        assert sql(claim(i1, s1, 2)) == "0", "sibling refresh admitted during legacy update"
        finish(writer, "ROLLBACK;")
    assert sql(read(i1, s1, 2)) == "f", "rolled-back legacy update left a tombstone"

    # Reverse arrival order. A legacy writer must not lock the family ahead
    # of its edges or deadlock while an ordinary OAuth reader finishes.
    with subprocess.Popen(psql + ["-v", "VERBOSITY=verbose"], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, text=True) as stale:
        assert query(stale, f"""BEGIN ISOLATION LEVEL REPEATABLE READ;
            SELECT count(*) FROM jumia_oauth_private.verified_exchange_shop WHERE exchange_id='{e}' AND NOT invalidated;""") == "2"
        with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env, text=True) as reader:
            assert query(reader, "BEGIN;\n" + read(i1, s1, 2)) == "f"
            with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env, text=True) as writer:
                send(writer, legacy_update)
                for _ in range(40):
                    if sql("""SELECT EXISTS(SELECT FROM pg_stat_activity
                        WHERE application_name='legacy_oauth_fixture' AND cardinality(pg_blocking_pids(pid))>0);""") == "t":
                        break
                else:
                    raise AssertionError("legacy writer did not wait for the reader's edge lock")
                finish(reader, "COMMIT;")
                assert line(writer) == i2
                finish(writer, "COMMIT;")
        assert_no_snapshot_read(stale, read(i1, s1, 2))
    assert sql(read(i1, s1, 2)) == "t"
    assert sql(claim(i1, s1, 2)) == "0"
    print("Independent legacy update: both lock orders exercised, rollback safe, committed same-value write revokes family")


def main():
    if not __debug__:
        raise RuntimeError("Run without Python optimization so assertions are enabled")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pre-migration", action="store_true", help="run the contract against the RED baseline")
    args = parser.parse_args()
    env = {k: v for k, v in os.environ.items() if not k.startswith("PG")}
    with tempfile.TemporaryDirectory(prefix="jumia-oauth-", dir="/tmp") as socket:
        data = socket + "/db"
        subprocess.run(["initdb", "-D", data, "-U", "postgres", "-A", "trust",
                        "--no-locale", "-E", "UTF8"], check=True, env=env, stdout=subprocess.DEVNULL)
        ctl = ["pg_ctl", "-D", data, "-w"]
        subprocess.run(ctl + ["start", "-l", socket + "/postgres.log",
                              "-o", f"-k {socket} -c listen_addresses='' -c statement_timeout=8s"],
                       check=True, env=env)
        try:
            psql = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "postgres", "-d", "postgres"]

            def sql(statement):
                return subprocess.check_output(psql, input=statement, text=True, env=env, timeout=10).strip()

            sql((HERE / "jumia_order_scheduler_storage_fixture.inc.sql").read_text())
            sql("""
                CREATE ROLE jumia_order_scheduler;
                ALTER TABLE public.marketplace_integrations
                  ADD COLUMN access_token text, ADD COLUMN refresh_token text, ADD COLUMN token_expires_at timestamptz,
                  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
                ALTER TABLE public.marketplace_integrations DROP CONSTRAINT marketplace_integrations_merchant_id_fkey;
                ALTER TABLE public.marketplace_integrations ADD FOREIGN KEY (merchant_id)
                  REFERENCES public.merchants(id) ON DELETE CASCADE;
                GRANT SELECT,INSERT,UPDATE,DELETE,TRUNCATE ON public.marketplace_integrations TO service_role;
            """)
            if not args.pre_migration:
                sql(MIGRATION.read_text())
            sql(CONTRACT.read_text())
            # Mirror the later durable lease reference without loading unrelated migrations.
            sql("""
                CREATE SCHEMA jumia_order_private;
                CREATE TABLE jumia_order_private.lease (
                  oauth_family_id uuid REFERENCES jumia_oauth_private.family_fence(id)
                );
            """)
            sql(CONTRACT.read_text())
            race_migrations(sql, psql, env)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env)


if __name__ == "__main__":
    main()
