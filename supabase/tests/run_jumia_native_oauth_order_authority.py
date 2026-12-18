"""Run the historical OAuth order receipt test on disposable, socket-only PG17."""

import json
import os
from pathlib import Path
import select
import subprocess
import sys
import tempfile
from uuid import UUID

sys.dont_write_bytecode = True
from run_jumia_order_cross_window_overlap import HERE, MIGRATIONS, VAT_SCHEMA, VAT_TRIGGERS

FIXTURE = HERE / "jumia_native_oauth_order_authority.sql"


def check_separate_sessions(psql, env):
    seed = json.loads(subprocess.check_output(psql + ["-v", "oauth_order_session_setup=1", "-f", FIXTURE],
                                              env=env, text=True, timeout=8).strip())
    scope = seed["scope"]
    proof, merchant, integration, shop = map(UUID, (seed["proof"], scope["merchantId"], scope["integrationId"], scope["shopId"]))
    # These values come from the synthetic 172000/183000 setup, not a caller.
    scope_sql = json.dumps(scope).replace("'", "''")
    enroll = f"SELECT jumia_order_private.record_native_oauth_order_authority('{proof}','{scope_sql}');"
    count = f"SELECT count(*) FROM jumia_order_private.native_oauth_order_authority WHERE integration_id='{integration}';"
    add_sibling = f"""INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
          is_active,connection_method,sync_config) VALUES('10000000-0000-4000-8000-000000000009',
          '{merchant}','jumia','  '||upper('{shop}')||'  ','oauth-race','GH',true,'oauth','{{"orders":false}}');"""

    def sql(statement):
        return subprocess.check_output(psql, input=statement, env=env, text=True, timeout=8).strip()

    def query(session, statement, want):
        session.stdin.write(statement + "\n")
        session.stdin.flush()
        if not select.select([session.stdout], [], [], 5)[0]:
            session.kill()
            raise RuntimeError("independent PostgreSQL session did not acknowledge")
        got = session.stdout.readline().strip()
        if got != want:
            raise RuntimeError(f"expected {want!r} from independent session; got {got!r}")

    def finish(session, transaction):
        session.stdin.write(transaction + ";\n")
        session.stdin.close()
        if session.wait(timeout=5) != 0:
            raise RuntimeError(f"independent session could not {transaction}")

    def session():
        return subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env, text=True)

    with session() as writer:
        query(writer, "BEGIN; " + add_sibling + " SELECT 'sibling pending';", "sibling pending")
        if sql(enroll) != "f" or sql(count) != "0":
            raise RuntimeError("enrollment raced an in-flight active sibling INSERT")
        finish(writer, "ROLLBACK")
    with session() as first:
        query(first, "BEGIN; " + enroll, "t")
        if sql(enroll) != "f" or sql(count) != "0":
            raise RuntimeError("a concurrent call saw or added an uncommitted receipt")
        blocked = subprocess.run(psql, input="SET lock_timeout='100ms'; " + add_sibling,
                                 env=env, text=True, capture_output=True, timeout=8)
        if blocked.returncode == 0 or "lock timeout" not in blocked.stderr:
            raise RuntimeError("enrollment did not pin the parent against a sibling INSERT")
        finish(first, "ROLLBACK")
    if sql(count) != "0" or sql("BEGIN; " + enroll + " COMMIT;") != "t" or sql(enroll) != "f" or sql(count) != "1":
        raise RuntimeError("rollback/retry did not leave exactly one committed receipt")
    print("Separate PG17 sessions: sibling/issuer serialize; rollback leaves no row; replay after commit is held")


def main():
    before = sys.argv[1:] == ["--before-migration"]
    if sys.argv[1:] and not before:
        raise SystemExit("usage: run_jumia_native_oauth_order_authority.py [--before-migration]")
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    with tempfile.TemporaryDirectory(prefix="jumia-oauth-", dir="/tmp") as socket:
        data = socket + "/db"
        log = Path(socket) / "postgres.log"
        subprocess.run(["initdb", "-D", data, "-A", "trust", "-U", "postgres", "--no-locale", "-E", "UTF8"],
                       check=True, env=env, timeout=20, stdout=subprocess.DEVNULL)
        ctl = ["pg_ctl", "-D", data, "-w", "-t", "15"]
        try:
            subprocess.run(ctl + ["start", "-l", log, "-o",
                                  f"-k {socket} -c listen_addresses='' -c statement_timeout=12s"],
                           check=True, env=env, timeout=20)
        except subprocess.CalledProcessError:
            if log.exists():
                print(log.read_text(), file=sys.stderr)
            raise
        try:
            psql = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket,
                    "-U", "postgres", "-d", "postgres"]
            args = [
                "-f", HERE / "jumia_order_scheduler_storage_fixture.inc.sql",
                "-f", HERE / "jumia_order_durable_window_fixture.inc.sql",
                "-c", VAT_SCHEMA,
                "-c", """ALTER TABLE public.marketplace_integrations
                        ADD COLUMN access_token text, ADD COLUMN refresh_token text, ADD COLUMN token_expires_at timestamptz;
                        ALTER TABLE public.marketplace_integrations DROP CONSTRAINT marketplace_integrations_merchant_id_fkey;
                        ALTER TABLE public.marketplace_integrations ADD FOREIGN KEY (merchant_id)
                          REFERENCES public.merchants(id) ON DELETE CASCADE;
                        CREATE UNIQUE INDEX marketplace_integrations_merchant_platform_shop_marketplace_key
                          ON public.marketplace_integrations(merchant_id,platform,shop_id,marketplace_key);
                        DROP ROLE jumia_quota_reserver;""",
                "-f", MIGRATIONS / "20260626130058_replace_imported_order_items_rpc.sql",
                "-f", MIGRATIONS / "20260930160089_suppress_unchanged_tax_subtotal_rebuilds.sql",
                "-c", VAT_TRIGGERS,
            ]
            sources = (
                "20260627134638_preserve_imported_order_item_snapshots",
                "20260818150000_jumia_self_authorization_business_client_persistence",
                "20261203033941_jumia_request_quota",
                "20261203114545_jumia_order_scheduler_storage",
                "20261203120000_jumia_order_scheduler_notification_receipt",
                "20261203121459_jumia_order_scheduler_notification_writer",
                "20261203170000_jumia_shared_quota_transaction",
                "20261203172000_jumia_operational_oauth_family",
                "20261203180000_jumia_order_durable_window",
                "20261203180500_jumia_order_durable_window_execution",
                "20261203183000_jumia_operational_shop_observation",
                "20261203186000_jumia_order_cross_window_overlap",
                "20261203188000_jumia_order_cache_payload_binding",
                "20261203189000_jumia_native_order_checkpoint",
            )
            if not before:
                sources += ("20261203195000_jumia_native_oauth_order_authority",)
            for name in sources:
                args.extend(["-f", MIGRATIONS / (name + ".sql")])
            outcome = subprocess.run(psql + args + ["-f", FIXTURE], env=env, timeout=35)
            if outcome.returncode:
                raise SystemExit(outcome.returncode)
            residue = subprocess.check_output(psql + ["-c", """
                SELECT (SELECT count(*) FROM jumia_order_private.native_oauth_order_authority)
                     + (SELECT count(*) FROM jumia_operational_private.observation)
                     + (SELECT count(*) FROM jumia_oauth_private.family);"""], env=env, text=True, timeout=8)
            if residue.strip() != "0":
                raise RuntimeError("OAuth order enrollment suite leaked fixtures")
            print("Historical OAuth order enrollment: PG17 SQL contracts passed; fixture rows rolled back")
            check_separate_sessions(psql, env)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
