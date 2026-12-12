"""Run exact delivered OAuth overlap on disposable socket-only PG17."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from uuid import UUID

sys.dont_write_bytecode = True
from run_jumia_native_oauth_order_checkpoint import entitlement_definition
from run_jumia_native_oauth_order_finish import EFFECT, FINISH, MANIFEST, NOTIFICATION, SELECTION, SOURCES, acl_snapshot, check_pins
from run_jumia_order_cross_window_overlap import HERE, MIGRATIONS, VAT_SCHEMA, VAT_TRIGGERS

CARRY = "20261203208000_jumia_native_oauth_order_carry"
FIXTURE = HERE / "jumia_native_oauth_order_carry.sql"
RETAINED = "20261203206000_jumia_native_oauth_order_retained_selection"
READBACK = "20261203207000_jumia_native_oauth_order_manifest_readback"
INTEGRATION = ("20261203209000_jumia_native_oauth_order_carry_integration", "20261203210000_jumia_native_oauth_order_carry_finish")


def check_committed_ack(psql, env):
    def sql(statement):
        return subprocess.check_output(psql, input=statement, env=env, text=True, timeout=8).strip()

    data = json.loads(subprocess.check_output(psql + ["-v", "oauth_carry_session_setup=1", "-f", FIXTURE],
                                              env=env, text=True, timeout=12))
    lease = UUID(data["leaseId"])
    args = json.dumps(data).replace("'", "''")
    call = f"""SELECT jumia_order_private.record_native_oauth_order_carried_completion(
        (x.v->>'leaseId')::uuid,x.v->>'orderId',x.v->>'listingFingerprint',
        x.v->'projection',x.v->'items',x.v->'cacheFrame',x.v->'effectScope') FROM (SELECT '{args}'::jsonb v) x;"""
    subprocess.run(psql, input=f"BEGIN; SET LOCAL synchronous_commit=on; {call} COMMIT;",
                   stdout=subprocess.DEVNULL, check=True, env=env, text=True, timeout=8)
    snapshot = f"""SELECT jsonb_build_array(x.xmin::text,x.ctid::text,x.cmin::text,to_jsonb(x))
      FROM jumia_order_private.native_oauth_order_carry x WHERE x.lease_id='{lease}';"""
    before = sql(snapshot)
    if not before or sql(call) != "t" or sql(snapshot) != before:
        raise RuntimeError("lost carry reply did not retain exactly one unchanged current receipt")
    print("Separate PG17 sessions: discarded carry reply re-acknowledges one unchanged immutable receipt", flush=True)


def main():
    before = sys.argv[1:] == ["--before-migration"]
    integrated = sys.argv[1:] == ["--with-carry-integration"]
    if sys.argv[1:] and not (before or integrated):
        raise SystemExit("usage: run_jumia_native_oauth_order_carry.py [--before-migration|--with-carry-integration]")
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    names = (SELECTION, MANIFEST, EFFECT, NOTIFICATION, FINISH, RETAINED, READBACK)
    check_pins(names)
    if integrated:
        check_pins((CARRY,) + INTEGRATION)
    with tempfile.TemporaryDirectory(prefix="jumia-oauth-carry-", dir="/tmp") as socket:
        data = socket + "/db"
        log = Path(socket) / "postgres.log"
        subprocess.run(["initdb", "-D", data, "-A", "trust", "-U", "postgres", "--no-locale", "-E", "UTF8"],
                       check=True, env=env, timeout=20, stdout=subprocess.DEVNULL)
        ctl = ["pg_ctl", "-D", data, "-w", "-t", "15"]
        try:
            subprocess.run(ctl + ["start", "-l", log, "-o",
                                  f"-k {socket} -c listen_addresses='' -c statement_timeout=15s"],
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
                subprocess.run(psql + ["-f", MIGRATIONS / (CARRY + ".sql")], check=True, env=env, timeout=8)
                if acl_snapshot(psql, env) != before_acl:
                    raise RuntimeError("carry changed existing public function, private lease or role ACLs")
            if integrated:
                for name in INTEGRATION:
                    subprocess.run(psql + ["-f", MIGRATIONS / (name + ".sql")], check=True, env=env, timeout=8)
            outcome = subprocess.run(psql + ["-f", FIXTURE], env=env, timeout=45)
            if outcome.returncode:
                raise SystemExit(outcome.returncode)
            if subprocess.check_output(psql + ["-c", "SELECT count(*) FROM jumia_order_private.native_oauth_order_carry;"],
                                       env=env, text=True, timeout=8).strip() != "0":
                raise RuntimeError("transactional fixture leaked carry receipts")
            print("Native OAuth order overlap: PG17 exact ancestry, current receipt, held alternatives and ACLs passed", flush=True)
            for suffix in ("order_scheduler_storage", "native_order_checkpoint"):
                subprocess.run(psql + ["-f", HERE / f"jumia_{suffix}.sql"], check=True, env=env, timeout=35)
            check_committed_ack(psql, env)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
