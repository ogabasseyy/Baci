"""Replay the native order selection contract on disposable, socket-only PG17."""

import json
import os
from pathlib import Path
import select
import subprocess
import sys
import tempfile
from uuid import UUID

sys.dont_write_bytecode = True
from run_jumia_native_oauth_order_checkpoint import entitlement_definition
from run_jumia_order_cross_window_overlap import HERE, MIGRATIONS, VAT_SCHEMA, VAT_TRIGGERS

FIXTURE = HERE / "jumia_native_oauth_order_selection.sql"
MIGRATION = "20261203200000_jumia_native_oauth_order_selection"
SOURCES = (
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
    "20261203190000_jumia_completed_order_sample",
    "20261203191000_jumia_native_order_selection",
    "20261203193000_jumia_native_order_window_subdivision",
    "20261203194000_jumia_native_order_contracted_selection",
    "20261203195000_jumia_native_oauth_order_authority",
    "20261203196000_jumia_native_order_work_hint",
    "20261203198000_jumia_native_oauth_order_checkpoint",
)


def check_sessions(psql, env):
    def sql(statement):
        return subprocess.check_output(psql, input=statement, env=env, text=True, timeout=8).strip()

    seed = json.loads(subprocess.check_output(
        psql + ["-v", "oauth_selection_session_setup=1", "-f", FIXTURE],
        env=env, text=True, timeout=8,
    ))
    integration, first, second = map(UUID, (seed["integration"], seed["first"], seed["second"]))

    def call(proof):
        return f"""jumia_order_private.open_native_oauth_order_selection(
            '{integration}','{proof}','2004-01-01T12:40:00Z')"""

    state = f"""SELECT
      (SELECT count(*) FROM jumia_order_private.work_window WHERE integration_id='{integration}') || ':' ||
      (SELECT count(*) FROM jumia_order_private.lease WHERE integration_id='{integration}') || ':' ||
      (SELECT count(*) FROM jumia_order_private.native_observation_use WHERE observation_id IN ('{first}','{second}'));"""

    with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env, text=True) as issuer:
        try:
            # Do not read any receipt bytes: the client sees only that its
            # synthetic barrier was reached, and intentionally discards the ID.
            issuer.stdin.write(f"BEGIN; SELECT CASE WHEN {call(first)} IS NOT NULL THEN 'issued' END;\n")
            issuer.stdin.flush()
            if not select.select([issuer.stdout], [], [], 5)[0] or issuer.stdout.readline().strip() != "issued":
                raise RuntimeError("first selection did not reach its uncommitted barrier")
            if sql(f"SELECT {call(first)} IS NULL AND {call(second)} IS NULL;") != "t" or sql(state) != "0:0:0":
                raise RuntimeError("concurrent same/distinct proofs escaped the source latch")
            issuer.stdin.write("COMMIT;\n")
            issuer.stdin.close()
            if issuer.wait(timeout=5):
                raise RuntimeError("first selection did not commit")
        finally:
            if issuer.poll() is None:
                issuer.kill()
    if sql(f"SELECT {call(first)} IS NULL AND {call(second)} IS NULL;") != "t" or sql(state) != "1:1:1":
        raise RuntimeError("response loss, consumed seal or occupied generation issued another lease")
    print("Separate PG17 sessions: in-flight and committed unacknowledged selection retain one window, lease and seal use",
          flush=True)


def acl_snapshot(psql, env):
    return subprocess.check_output(psql + ["-c", """
        SELECT jsonb_build_array(
            (SELECT jsonb_object_agg(p.oid::regprocedure::text,jsonb_build_array(p.proowner,p.proacl))
                FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
                OR p.oid='jumia_order_private.allowed(text,uuid,text,text)'::regprocedure),
            (SELECT nspacl FROM pg_namespace WHERE oid='jumia_order_private'::regnamespace),
            (SELECT jsonb_build_array(relowner,relacl,relrowsecurity)
                FROM pg_class WHERE oid='jumia_order_private.lease'::regclass),
            (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.oid) FROM pg_auth_members m));"""],
        env=env, text=True, timeout=8)


def main():
    before = sys.argv[1:] == ["--before-migration"]
    if sys.argv[1:] and not before:
        raise SystemExit("usage: run_jumia_native_oauth_order_selection.py [--before-migration]")
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    with tempfile.TemporaryDirectory(prefix="jumia-oauth-select-", dir="/tmp") as socket:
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
                "-c", """ALTER TABLE public.marketplace_integrations ADD COLUMN access_token text,
                    ADD COLUMN refresh_token text, ADD COLUMN token_expires_at timestamptz;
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
            for name in SOURCES:
                args.extend(["-f", MIGRATIONS / (name + ".sql")])
            subprocess.run(psql + args, check=True, env=env, timeout=35)
            if not before:
                before_acl = acl_snapshot(psql, env)
                subprocess.run(psql + ["-f", MIGRATIONS / (MIGRATION + ".sql")], check=True, env=env, timeout=8)
                if acl_snapshot(psql, env) != before_acl:
                    raise RuntimeError("selection migration changed existing public function, private storage or role ACLs")
            outcome = subprocess.run(psql + ["-f", FIXTURE], env=env, timeout=35)
            if outcome.returncode:
                raise SystemExit(outcome.returncode)
            residue = sql_residue(psql, env)
            if residue != "0:0:0:0":
                raise RuntimeError(f"transactional fixture leaked selection rows: {residue}")
            print("Native OAuth order selection: PG17 exact receipt, unchanged ACLs and rollback contracts passed", flush=True)
            check_sessions(psql, env)
            for suffix in ("order_scheduler_storage", "order_durable_window", "native_order_checkpoint",
                           "native_order_selection", "native_order_window_subdivision", "native_order_contracted_selection",
                           "order_cross_window_overlap", "order_cache_payload_binding"):
                subprocess.run(psql + ["-f", HERE / f"jumia_{suffix}.sql"], check=True, env=env, timeout=35)
            print("Post-width PG17 regressions: signed legacy storage, SA native issuance/renewal/contraction and ordinary durable writers")
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


def sql_residue(psql, env):
    return subprocess.check_output(psql + ["-c", """
        SELECT (SELECT count(*) FROM jumia_order_private.work_window) || ':' ||
               (SELECT count(*) FROM jumia_order_private.lease) || ':' ||
               (SELECT count(*) FROM jumia_order_private.native_observation_use) || ':' ||
               (SELECT count(*) FROM jumia_order_private.native_checkpoint);"""], env=env, text=True, timeout=8).strip()


if __name__ == "__main__":
    main()
