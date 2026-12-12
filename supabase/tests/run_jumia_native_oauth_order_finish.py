"""Replay a native OAuth finish and lost terminal ACK on disposable PG17."""

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from uuid import UUID

sys.dont_write_bytecode = True
from run_jumia_native_oauth_order_checkpoint import entitlement_definition
from run_jumia_native_oauth_order_manifest import MIGRATION as MANIFEST
from run_jumia_native_oauth_order_selection import MIGRATION as SELECTION, SOURCES, acl_snapshot
from run_jumia_order_cross_window_overlap import HERE, MIGRATIONS, VAT_SCHEMA, VAT_TRIGGERS

EFFECT = "20261203203000_jumia_native_oauth_order_effect"
NOTIFICATION = "20261203204000_jumia_native_oauth_order_notification"
FINISH = "20261203205001_jumia_native_oauth_order_finish"
FIXTURE = HERE / "jumia_native_oauth_order_finish.sql"
REGISTRY = HERE.parents[1] / "apps/web/tools/db/replay-registry"


def check_pins(names):
    for name in names:
        filename = f"{name}.sql"
        digest = hashlib.sha256((MIGRATIONS / filename).read_bytes()).hexdigest()
        for kind in ("expected-pending-sources.txt", "pending-sources.txt"):
            if (REGISTRY / name / kind).read_text().strip() != f"{digest} {filename}":
                raise RuntimeError(f"{name} does not match {kind}")
        print(f"{name} {digest}", flush=True)


def check_committed_ack(psql, env):
    def sql(statement):
        return subprocess.check_output(psql, input=statement, env=env, text=True, timeout=8).strip()

    data = json.loads(subprocess.check_output(psql + ["-v", "oauth_finish_session_setup=1", "-f", FIXTURE],
                                              env=env, text=True, timeout=8))
    lease, integration = map(UUID, (data["lease"], data["integration"]))
    upper = "2004-01-01T12:40:00Z"
    call = f"jumia_order_private.finish_native_oauth_order_window('{lease}','{upper}'::timestamptz)"
    # Execute and commit on an independent backend. Do not consume the
    # returned Boolean: subsequent checks must show the committed outcome.
    subprocess.run(psql, input=f"BEGIN; SET LOCAL synchronous_commit=on; SELECT {call}; COMMIT;",
                   stdout=subprocess.DEVNULL, check=True, env=env, text=True, timeout=8)
    snapshot = f"""SELECT jsonb_build_array(
      (SELECT jsonb_build_array(w.xmin::text,w.ctid::text,w.cmin::text,to_jsonb(w)) FROM jumia_order_private.work_window w WHERE w.active_lease_id='{lease}'),
      (SELECT jsonb_build_array(l.xmin::text,l.ctid::text,l.cmin::text,to_jsonb(l)) FROM jumia_order_private.lease l WHERE l.id='{lease}'),
      (SELECT jsonb_build_array(c.xmin::text,c.ctid::text,c.cmin::text,to_jsonb(c)) FROM jumia_order_private.native_checkpoint c WHERE c.integration_id='{integration}'),
      (SELECT jsonb_build_array(t.xmin::text,t.ctid::text,t.cmin::text,to_jsonb(t)) FROM jumia_order_private.native_oauth_order_terminal t WHERE t.lease_id='{lease}')
    );"""
    before = sql(snapshot)
    if json.loads(before)[2][3]["completed_lease_id"] != str(lease):
        raise RuntimeError("discarded finish did not commit the exact checkpoint")
    sql(f"SELECT pg_sleep_until(expires_at+interval '5 milliseconds') FROM jumia_order_private.lease WHERE id='{lease}';")
    if sql(f"SELECT {call};") != "t" or sql(snapshot) != before:
        raise RuntimeError("fresh session did not observe the unchanged terminal ACK after expiry")
    if sql(f"SELECT jumia_order_private.finish_native_oauth_order_window('{lease}','2004-01-01T12:40:01Z');") != "f":
        raise RuntimeError("terminal ACK accepted a different upper cursor")
    if sql(f"SELECT jumia_order_private.finish_work_window('{lease}','{upper}');") != "t" or sql(snapshot) != before:
        raise RuntimeError("legacy owner ACK observation changed persisted rows")
    print("Separate PG17 sessions: discarded finish response, expired proof, exact semantic and physical terminal ACK", flush=True)


def main():
    modes = ([], ["--before-migration"], ["--manifest-prefix-red"])
    if sys.argv[1:] not in modes:
        raise SystemExit("usage: run_jumia_native_oauth_order_finish.py [--before-migration|--manifest-prefix-red]")
    prefix = sys.argv[1:] == ["--manifest-prefix-red"]
    before = bool(sys.argv[1:])
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    names = (SELECTION, MANIFEST) + (() if prefix else (EFFECT, NOTIFICATION))
    check_pins(names)
    with tempfile.TemporaryDirectory(prefix="jumia-oauth-finish-", dir="/tmp") as socket:
        data = socket + "/db"
        log = Path(socket) / "postgres.log"
        subprocess.run(["initdb", "-D", data, "-A", "trust", "-U", "postgres", "--no-locale", "-E", "UTF8"],
                       check=True, env=env, timeout=20, stdout=subprocess.DEVNULL)
        ctl = ["pg_ctl", "-D", data, "-w", "-t", "15"]
        try:
            subprocess.run(ctl + ["start", "-l", log, "-o",
                                  f"-k {socket} -c listen_addresses='' -c statement_timeout=18s"],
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
                "-c", """ALTER TABLE public.order_items ALTER COLUMN price TYPE numeric(10,2),
                    ALTER COLUMN line_extension_amount TYPE numeric(12,2);""",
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
            for name in SOURCES + names:
                args.extend(["-f", MIGRATIONS / (name + ".sql")])
            subprocess.run(psql + args, check=True, env=env, timeout=35)
            if not before:
                before_acl = acl_snapshot(psql, env)
                subprocess.run(psql + ["-f", MIGRATIONS / (FINISH + ".sql")], check=True, env=env, timeout=8)
                if acl_snapshot(psql, env) != before_acl:
                    raise RuntimeError("finish migration changed existing public function, private lease or role ACLs")
            outcome = subprocess.run(psql + ["-f", FIXTURE], env=env, timeout=45)
            if outcome.returncode:
                raise SystemExit(outcome.returncode)
            if subprocess.check_output(psql + ["-c",
                "SELECT count(*) FROM jumia_order_private.native_oauth_order_terminal;"],
                env=env, text=True, timeout=8).strip() != "0":
                raise RuntimeError("transactional fixture leaked terminal receipts")
            print("Native OAuth order finish: PG17 current proofs, guarded CAS, rollback and ACLs passed", flush=True)
            for suffix in ("order_scheduler_storage", "native_order_checkpoint", "native_oauth_order_manifest"):
                subprocess.run(psql + ["-f", HERE / f"jumia_{suffix}.sql"], check=True, env=env, timeout=35)
            check_committed_ack(psql, env)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
