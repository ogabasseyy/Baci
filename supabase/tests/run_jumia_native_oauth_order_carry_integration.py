"""Run native mixed OAuth rollover on real disposable PG17 Unix sockets."""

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

RETAINED = "20261203206000_jumia_native_oauth_order_retained_selection"
READBACK = "20261203207000_jumia_native_oauth_order_manifest_readback"
CARRY = "20261203208000_jumia_native_oauth_order_carry"
INTEGRATION = "20261203209000_jumia_native_oauth_order_carry_integration"
FINISH_CARRY = "20261203210000_jumia_native_oauth_order_carry_finish"
FIXTURE = HERE / "jumia_native_oauth_order_carry_integration.sql"


def independent_sessions(psql, env):
    def sql(statement, *args, discard=False):
        result = subprocess.run(psql + list(args), input=statement, text=True, check=True, env=env, timeout=16,
                                stdout=subprocess.DEVNULL if discard else subprocess.PIPE)
        return (result.stdout or "").strip()

    seed = json.loads(sql("", "-v", "rollover_session_setup=1", "-f", FIXTURE))
    request = seed["request"]
    lease, prior = UUID(request["leaseId"]), UUID(seed["priorLease"])
    integration = UUID(request["scope"]["integrationId"])
    carried, fresh = (json.dumps(seed[key]) for key in ("carried", "fresh"))
    request_vars = ("-v", f"listing={json.dumps(request)}")
    expected = {**request, "status": "ready", "members": [
        {**request["members"][0], "status": "pending"}, {**request["members"][1], "status": "completed"},
    ]}
    if json.loads(sql("SELECT jumia_order_private.attest_native_oauth_order_window(:'listing'::jsonb);", *request_vars)) != expected:
        raise RuntimeError("committed earlier windows did not provide exact mixed-window status")
    canonical = UUID(sql("", "-v", "rollover_session_effect=1", "-v", f"fresh={fresh}", "-f", FIXTURE))
    finish = f"jumia_order_private.finish_native_oauth_order_window('{lease}','2004-01-01T12:45:00Z')"
    if sql(f"SELECT {finish};") != "f":
        raise RuntimeError("completed status without a fresh current carry receipt advanced the cursor")
    new_delivery = sql(f"SELECT jumia_order_private.claim_native_oauth_order_notification('{lease}','oauth-rollover-ke-new','{canonical}');")
    if not new_delivery or json.loads(new_delivery) != {"status": "delivered"}:
        raise RuntimeError("new member did not remain exact recorded delivery on replay")
    if sql(f"SELECT jumia_order_private.claim_native_oauth_order_notification('{lease}','oauth-effect-ng','{UUID(seed['canonical'])}');"):
        raise RuntimeError("historical member unexpectedly received a current notification permit")
    carry = """SELECT jumia_order_private.record_native_oauth_order_carried_completion((x.v->>'leaseId')::uuid,
      x.v->>'orderId',x.v->>'listingFingerprint',x.v->'projection',x.v->'items',x.v->'cacheFrame',x.v->'effectScope')
      FROM (SELECT :'carried'::jsonb v) x;"""
    sql(f"BEGIN; {carry} COMMIT;", "-v", f"carried={carried}", discard=True)
    if json.loads(sql("SELECT jumia_order_private.read_back_native_oauth_order_manifest(:'listing'::jsonb);", *request_vars)) != expected:
        raise RuntimeError("retained exact manifest missed committed carry or new member evidence")
    sql(f"BEGIN; SELECT {finish}; COMMIT;", discard=True)
    terminal = f"""SELECT jsonb_build_array(
      (SELECT to_jsonb(c) FROM jumia_order_private.native_checkpoint c WHERE integration_id='{integration}'),
      (SELECT jsonb_build_array(x.ctid::text,x.xmin::text,to_jsonb(x))
        FROM jumia_order_private.native_oauth_order_terminal x WHERE x.lease_id='{lease}'),
      (SELECT jsonb_build_array(x.ctid::text,x.xmin::text,to_jsonb(x))
        FROM jumia_order_private.native_oauth_order_terminal_carry x WHERE x.lease_id='{lease}'),
      (SELECT count(*) FROM jumia_order_private.native_oauth_notification_attempt a WHERE a.lease_id='{lease}'));"""
    state = sql(terminal)
    checkpoint, receipt, carry_receipt, attempts = json.loads(state)
    if checkpoint["completed_lease_id"] != str(lease) or receipt is None or carry_receipt is None or attempts != 1:
        raise RuntimeError("mixed finish lost result did not retain exact new-only attempt, carry and terminal")
    sql(f"SELECT pg_sleep_until(expires_at+interval '5 milliseconds') FROM jumia_order_private.lease WHERE id='{lease}';")
    if sql(f"SELECT {finish};") != "t" or sql(terminal) != state:
        raise RuntimeError("expired latest terminal did not acknowledge exact immutable mixed evidence read-only")
    if sql(f"SELECT jumia_order_private.finish_native_oauth_order_window('{prior}','2004-01-01T12:40:00Z');") != "f":
        raise RuntimeError("older ancestor was incorrectly presented as the latest terminal ACK")
    print("ok - independent socket mixed rollover: exact carry, one new attempt, discarded finish ACK and read-only expiry replay", flush=True)


def main():
    additions = {(): (INTEGRATION, FINISH_CARRY), ("--before-migration",): (), ("--before-finish",): (INTEGRATION,)}
    if tuple(sys.argv[1:]) not in additions:
        raise SystemExit("usage: run_jumia_native_oauth_order_carry_integration.py [--before-migration|--before-finish]")
    enabled = additions[tuple(sys.argv[1:])]
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    prereqs = (SELECTION, MANIFEST, EFFECT, NOTIFICATION, FINISH, RETAINED, READBACK, CARRY)
    check_pins(prereqs + enabled)
    with tempfile.TemporaryDirectory(prefix="jumia-rollover-", dir="/tmp") as socket:
        data = socket + "/db"
        subprocess.run(["initdb", "-D", data, "-A", "trust", "-U", "postgres", "--no-locale", "-E", "UTF8"],
                       check=True, env=env, timeout=20, stdout=subprocess.DEVNULL)
        ctl = ["pg_ctl", "-D", data, "-w", "-t", "15"]
        subprocess.run(ctl + ["start", "-l", Path(socket) / "postgres.log", "-o",
                              f"-k {socket} -c listen_addresses='' -c statement_timeout=14s"],
                       check=True, env=env, timeout=20)
        try:
            psql = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "postgres", "-d", "postgres"]
            setup = [
                "-f", HERE / "jumia_order_scheduler_storage_fixture.inc.sql",
                "-f", HERE / "jumia_order_durable_window_fixture.inc.sql",
                "-c", "ALTER TABLE public.merchants ADD COLUMN plan_expires_at timestamptz;",
                "-c", entitlement_definition(), "-c", VAT_SCHEMA,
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
            for name in SOURCES + prereqs:
                setup.extend(["-f", MIGRATIONS / f"{name}.sql"])
            subprocess.run(psql + setup, check=True, env=env, timeout=35)
            if enabled:
                acl = acl_snapshot(psql, env)
                for name in enabled:
                    subprocess.run(psql + ["-f", MIGRATIONS / f"{name}.sql"], check=True, env=env, timeout=8)
                if acl_snapshot(psql, env) != acl:
                    raise RuntimeError("mixed rollover changed prior public functions, lease or role ACLs")
            result = subprocess.run(psql + ["-f", FIXTURE], env=env, timeout=35)
            if result.returncode:
                raise SystemExit(result.returncode)
            for suffix in ("native_oauth_order_manifest", "native_oauth_order_manifest_readback", "native_oauth_order_finish"):
                subprocess.run(psql + ["-f", HERE / f"jumia_{suffix}.sql"], check=True, env=env, timeout=35)
            independent_sessions(psql, env)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
