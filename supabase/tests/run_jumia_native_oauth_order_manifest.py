"""Exercise the native OAuth manifest with real migrations on socket-only PG17."""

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
from run_jumia_native_oauth_order_selection import MIGRATION as SELECTION, SOURCES, acl_snapshot
from run_jumia_order_cross_window_overlap import HERE, MIGRATIONS, VAT_SCHEMA, VAT_TRIGGERS

MIGRATION = "20261203202000_jumia_native_oauth_order_manifest"
FIXTURE = HERE / "jumia_native_oauth_order_manifest.sql"


def check_sessions(psql, env):
    def sql(statement):
        return subprocess.check_output(psql, input=statement, env=env, text=True, timeout=8).strip()

    seed = json.loads(subprocess.check_output(
        psql + ["-v", "oauth_manifest_session_setup=1", "-f", FIXTURE],
        env=env, text=True, timeout=8,
    ))
    window = UUID(seed["leaseId"])
    args = json.dumps(seed).replace("'", "''")
    call = f"jumia_order_private.attest_native_oauth_order_window('{args}')"
    count = f"SELECT count(*) FROM jumia_order_private.work_member WHERE window_id='{window}';"
    with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env, text=True) as holder:
        try:
            holder.stdin.write("BEGIN; "
                               f"SELECT 'locked' FROM jumia_order_private.work_window WHERE id='{window}' FOR UPDATE;\n")
            holder.stdin.flush()
            if not select.select([holder.stdout], [], [], 5)[0] or holder.stdout.readline().strip() != "locked":
                raise RuntimeError("independent session did not lock the work window")
            if sql(f"SELECT {call} IS NULL;") != "t" or sql(count) != "0":
                raise RuntimeError("manifest mutated an occupied generation")
            holder.stdin.write("ROLLBACK;\n")
            holder.stdin.close()
            if holder.wait(timeout=5):
                raise RuntimeError("independent holder could not roll back")
        finally:
            if holder.poll() is None:
                holder.kill()
    if sql(f"SELECT {call}->>'status';") != "ready" or sql(count) != "2":
        raise RuntimeError("released generation could not attest the two-country manifest")
    if sql(f"SELECT {call}->>'status';") != "ready" or sql(count) != "2":
        raise RuntimeError("committed exact replay duplicated existing members")
    print("Separate PG17 sessions: lock contention holds and committed exact replay retains two members", flush=True)


def main():
    before = sys.argv[1:] == ["--before-migration"]
    if sys.argv[1:] and not before:
        raise SystemExit("usage: run_jumia_native_oauth_order_manifest.py [--before-migration]")
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    with tempfile.TemporaryDirectory(prefix="jumia-oauth-manifest-", dir="/tmp") as socket:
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
            for name in SOURCES + (SELECTION,):
                args.extend(["-f", MIGRATIONS / (name + ".sql")])
            subprocess.run(psql + args, check=True, env=env, timeout=35)
            if not before:
                before_acl = acl_snapshot(psql, env)
                subprocess.run(psql + ["-f", MIGRATIONS / (MIGRATION + ".sql")], check=True, env=env, timeout=8)
                if acl_snapshot(psql, env) != before_acl:
                    raise RuntimeError("manifest migration changed existing public function, private lease or role ACLs")
            outcome = subprocess.run(psql + ["-f", FIXTURE], env=env, timeout=35)
            if outcome.returncode:
                raise SystemExit(outcome.returncode)
            if subprocess.check_output(psql + ["-c", """
                SELECT (SELECT count(*) FROM jumia_order_private.work_member)
                     + (SELECT count(*) FROM jumia_order_private.work_window)
                     + (SELECT count(*) FROM jumia_order_private.lease);"""], env=env, text=True, timeout=8).strip() != "0":
                raise RuntimeError("transactional manifest fixture leaked rows")
            print("Native OAuth order manifest: PG17 exact membership, holds, rollback and ACLs passed", flush=True)
            for suffix in ("order_durable_window", "native_order_checkpoint", "order_cross_window_overlap",
                           "order_cache_payload_binding", "native_oauth_order_selection"):
                subprocess.run(psql + ["-f", HERE / f"jumia_{suffix}.sql"], check=True, env=env, timeout=35)
            check_sessions(psql, env)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
