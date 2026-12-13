"""Replay the actual Jumia order stack on synthetic, socket-only PostgreSQL 17."""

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

FIXTURE = HERE / "jumia_native_oauth_order_checkpoint.sql"
ENTITLEMENT_SOURCE = MIGRATIONS / "20261022133541_jumia_product_export_selections.sql"


def entitlement_definition():
    # The shared minimal fixture has a timeless pro-tier stub. Load the exact
    # production function, without unrelated product export DDL, to test expiry.
    name = "CREATE OR REPLACE FUNCTION private.merchant_has_marketplace_sync_v1("
    tail = ENTITLEMENT_SOURCE.read_text().split(name, 1)[1]
    return name + tail.split("\n$$;", 1)[0] + "\n$$;"


def check_separate_sessions(psql, env):
    seed = json.loads(subprocess.check_output(
        psql + ["-v", "oauth_checkpoint_session_setup=1", "-f", FIXTURE],
        env=env, text=True, timeout=8,
    ))
    scope = seed["scope"]
    merchant, integration, shop = map(UUID, (scope["merchantId"], scope["integrationId"], scope["shopId"]))
    history, first, second = map(UUID, (seed["history"], seed["first"], seed["second"]))
    scope_sql = json.dumps(scope).replace("'", "''")

    def enroll(proof):
        return f"""SELECT jumia_order_private.enroll_native_oauth_order_checkpoint(
            '{scope_sql}','{proof}','2004-01-01T12:34:56Z');"""

    state = f"""SELECT
          (SELECT count(*) FROM jumia_order_private.native_checkpoint WHERE integration_id='{integration}') || ':' ||
          (SELECT count(*) FROM jumia_order_private.native_observation_use
            WHERE observation_id IN ('{history}','{first}','{second}'));"""
    add_sibling = f"""INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
          is_active,connection_method,sync_config) VALUES(gen_random_uuid(),
          '{merchant}','jumia','  '||upper('{shop}')||'  ','oauth-race','GH',true,'oauth','{{"orders":false}}');"""

    def sql(statement):
        return subprocess.check_output(psql, input=statement, env=env, text=True, timeout=8).strip()

    def check_statement(session, statement, want):
        session.stdin.write(statement + "\n")
        session.stdin.flush()
        if not select.select([session.stdout], [], [], 5)[0]:
            session.kill()
            raise RuntimeError("independent PG session did not acknowledge")
        got = session.stdout.readline().strip()
        if got != want:
            raise RuntimeError(f"expected {want!r} from independent session; got {got!r}")

    def finish(session, transaction):
        session.stdin.write(transaction + ";\n")
        session.stdin.close()
        if session.wait(timeout=5) != 0:
            raise RuntimeError(f"independent PG session could not {transaction}")

    def session():
        return subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env, text=True)

    with session() as sibling:
        check_statement(sibling, "BEGIN; " + add_sibling + " SELECT 'pending';", "pending")
        if sql(enroll(first)) != "f" or sql(state) != "0:0":
            raise RuntimeError("checkpoint raced an in-flight same-shop sibling")
        finish(sibling, "ROLLBACK")
    with session() as claimant:
        check_statement(claimant, "BEGIN; " + enroll(first), "t")
        if sql(enroll(first)) != "f" or sql(enroll(second)) != "f" or sql(state) != "0:0":
            raise RuntimeError("concurrent same/different nonce call raced an uncommitted checkpoint")
        blocked = subprocess.run(psql, input="SET lock_timeout='100ms'; " + add_sibling,
                                 env=env, text=True, capture_output=True, timeout=8)
        if blocked.returncode == 0 or "lock timeout" not in blocked.stderr:
            raise RuntimeError("checkpoint did not pin the merchant against a new conflicting sibling")
        finish(claimant, "ROLLBACK")
    if sql(state) != "0:0" or sql(enroll(first)) != "t" or sql(state) != "1:1":
        raise RuntimeError("rolled-back use did not leave the same proof eligible for a unique commit")
    if sql(enroll(first)) != "f" or sql(enroll(second)) != "f" or sql(state) != "1:1":
        raise RuntimeError("replay after commit altered the checkpoint or consumed another proof")
    print("Separate PG17 sessions: sibling and same/different nonce claims hold; rollback/retry commits one floor and use")


def main():
    before = sys.argv[1:] == ["--before-migration"]
    if sys.argv[1:] and not before:
        raise SystemExit("usage: run_jumia_native_oauth_order_checkpoint.py [--before-migration]")
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    with tempfile.TemporaryDirectory(prefix="jumia-oauth-floor-", dir="/tmp") as socket:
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
            psql = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "postgres", "-d", "postgres"]
            args = [
                "-f", HERE / "jumia_order_scheduler_storage_fixture.inc.sql",
                "-f", HERE / "jumia_order_durable_window_fixture.inc.sql",
                "-c", "ALTER TABLE public.merchants ADD COLUMN plan_expires_at timestamptz;",
                "-c", entitlement_definition(),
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
                "20261203191000_jumia_native_order_selection",
                "20261203193000_jumia_native_order_window_subdivision",
                "20261203194000_jumia_native_order_contracted_selection",
                "20261203195000_jumia_native_oauth_order_authority",
                "20261203196000_jumia_native_order_work_hint",
            )
            if not before:
                sources += ("20261203198000_jumia_native_oauth_order_checkpoint",)
            for name in sources:
                args.extend(["-f", MIGRATIONS / (name + ".sql")])
            outcome = subprocess.run(psql + args + ["-f", FIXTURE], env=env, timeout=35)
            if outcome.returncode:
                raise SystemExit(outcome.returncode)
            residue = subprocess.check_output(psql + ["-c", """
                SELECT (SELECT count(*) FROM jumia_order_private.native_checkpoint)
                     + (SELECT count(*) FROM jumia_order_private.native_observation_use)
                     + (SELECT count(*) FROM jumia_order_private.native_oauth_order_authority)
                     + (SELECT count(*) FROM jumia_operational_private.observation)
                     + (SELECT count(*) FROM jumia_oauth_private.family);"""], env=env, text=True, timeout=8)
            if residue.strip() != "0":
                raise RuntimeError("OAuth order checkpoint SQL suite leaked fixtures")
            print("Fresh OAuth order checkpoint: PG17 SQL contracts passed; transactional fixtures rolled back")
            check_separate_sessions(psql, env)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
