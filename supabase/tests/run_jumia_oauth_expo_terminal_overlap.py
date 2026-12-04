"""Run the native OAuth Expo overlap on isolated PG17 Unix sockets, no HTTP."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from uuid import UUID

sys.dont_write_bytecode = True
from run_jumia_order_expo_terminal import (
    HERE, MIGRATIONS, VAT_SCHEMA, VAT_TRIGGERS, SELECTION, MANIFEST, EFFECT, NOTIFICATION, FINISH,
    RETAINED, READBACK, CARRY, INTEGRATION, FINISH_CARRY, EXPO, SOURCES, check_pins,
    entitlement_definition, acl_snapshot,
)

EXPO_CARRY = "20261203213000_jumia_oauth_expo_terminal_overlap"
FIXTURE = HERE / "jumia_oauth_expo_terminal_overlap.sql"


def session_runner(psql, env):
    def sql(statement, *args, discard=False):
        result = subprocess.run(psql + list(args), input=statement, text=True, env=env, timeout=8,
                                check=True, stdout=subprocess.DEVNULL if discard else subprocess.PIPE)
        return (result.stdout or "").strip()
    return sql


def legacy_ack_fixture(sql):
    legacy_fixture = HERE / "jumia_native_oauth_order_carry_integration.sql"
    seed = json.loads(sql("", "-v", "rollover_session_setup=1", "-f", legacy_fixture))
    request = seed["request"]
    lease = UUID(request["leaseId"])
    finish = f"jumia_order_private.finish_native_oauth_order_window('{lease}','2004-01-01T12:45:00Z')"
    sql("SELECT jumia_order_private.attest_native_oauth_order_window(:'request'::jsonb);",
        "-v", f"request={json.dumps(request)}")
    sql("", "-v", "rollover_session_effect=1", "-v", f"fresh={json.dumps(seed['fresh'])}", "-f", legacy_fixture)
    carry = f"""SELECT jumia_order_private.record_native_oauth_order_carried_completion('{lease}',
      f->>'orderId',f->>'listingFingerprint',f->'projection',f->'items',f->'cacheFrame',f->'effectScope')
      FROM (SELECT :'sample'::jsonb f) s;"""
    if sql(carry, "-v", f"sample={json.dumps(seed['carried'])}") != "t" or sql(f"SELECT {finish};") != "t":
        raise RuntimeError("the unchanged fixture could not commit an original delivery-only carry before migration")
    snapshot = f"""SELECT jsonb_build_array(ctid::text,xmin::text,to_jsonb(t))
      FROM jumia_order_private.native_oauth_order_terminal_carry t WHERE lease_id='{lease}';"""
    return finish, snapshot, sql(snapshot)


def independent_ack(sql):
    seed = json.loads(sql("", "-v", "expo_commit_setup=1", "-f", FIXTURE))
    request = seed["request"]
    lease = UUID(request["leaseId"])
    integration = UUID(request["scope"]["integrationId"])
    finish = f"jumia_order_private.finish_native_oauth_order_window('{lease}','2004-01-01T12:42:00Z')"
    carry = f"""SELECT jumia_order_private.record_native_oauth_order_carried_completion('{lease}',
      f->>'orderId',f->>'listingFingerprint',f->'projection',f->'items',f->'cacheFrame',f->'effectScope')
      FROM (SELECT :'sample'::jsonb f) s;"""
    bindings = ("-v", f"sample={json.dumps(seed['sample'])}")
    sql(f"BEGIN; {carry} COMMIT;", *bindings, discard=True)
    if sql(carry, *bindings) != "t":
        raise RuntimeError("a separate backend could not acknowledge the exact committed negative carry")
    sql(f"BEGIN; SELECT {finish}; COMMIT;", discard=True)
    snapshot = f"""SELECT jsonb_build_array(
      (SELECT completed_lease_id FROM jumia_order_private.native_checkpoint WHERE integration_id='{integration}'),
      (SELECT jsonb_build_array(k.ctid::text,k.xmin::text,to_jsonb(k))
        FROM jumia_order_private.native_oauth_order_expo_carry k WHERE k.lease_id='{lease}'),
      (SELECT jsonb_build_array(t.ctid::text,t.xmin::text,to_jsonb(t))
        FROM jumia_order_private.native_oauth_order_terminal t WHERE t.lease_id='{lease}'),
      (SELECT jsonb_build_array(t.ctid::text,t.xmin::text,to_jsonb(t))
        FROM jumia_order_private.native_oauth_order_terminal_carry t WHERE t.lease_id='{lease}'),
      (SELECT count(*) FROM jumia_order_private.native_oauth_notification_attempt WHERE lease_id='{lease}'));"""
    before = sql(snapshot)
    checkpoint, carried, terminal, supplementary, attempts = json.loads(before)
    if checkpoint != str(lease) or not (carried and terminal and supplementary) or attempts:
        raise RuntimeError("the discarded finish result did not preserve the checkpoint and exact typed terminal")
    sql(f"SELECT pg_sleep_until(expires_at+interval '5 milliseconds') FROM jumia_order_private.lease WHERE id='{lease}';")
    if sql(f"SELECT {finish};") != "t" or sql(snapshot) != before:
        raise RuntimeError("expired finish ACK did not preserve the exact immutable proof")
    print("ok - independent OAuth negative carry/finish commits, discarded ACKs and read-only expiry recovery", flush=True)


def main():
    if sys.argv[1:] not in ([], ["--before-migration"]):
        raise SystemExit("use --before-migration or no arguments")
    enabled = () if sys.argv[1:] else (EXPO_CARRY,)
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    prereqs = (SELECTION, MANIFEST, EFFECT, NOTIFICATION, FINISH, RETAINED, READBACK, CARRY, INTEGRATION, FINISH_CARRY, EXPO)
    check_pins(prereqs + enabled)
    with tempfile.TemporaryDirectory(prefix="jumia-oauth-expo-", dir="/tmp") as socket:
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
                "-c", """CREATE TABLE public.push_tokens(id uuid PRIMARY KEY, merchant_id uuid NOT NULL
                    REFERENCES public.merchants(id),token text NOT NULL UNIQUE,app_type text NOT NULL,is_active boolean,
                    platform text NOT NULL);""",
            ]
            for name in SOURCES + prereqs:
                setup.extend(["-f", MIGRATIONS / f"{name}.sql"])
            subprocess.run(psql + setup, check=True, env=env, timeout=35)
            acl = acl_snapshot(psql, env)
            sql = session_runner(psql, env)
            if enabled:
                # Existing fixtures use fixed provider order IDs. Keep committed
                # pre-upgrade evidence separate from the new-window fixtures.
                sql("CREATE DATABASE oauth_expo_legacy TEMPLATE postgres;")
                legacy_psql = [*psql[:-1], "oauth_expo_legacy"]
                legacy_sql = session_runner(legacy_psql, env)
                old_finish, old_snapshot, legacy_receipt = legacy_ack_fixture(legacy_sql)
            for name in enabled:
                for database in (psql, legacy_psql):
                    subprocess.run(database + ["-f", MIGRATIONS / f"{name}.sql"], check=True, env=env, timeout=8)
            if acl_snapshot(psql, env) != acl:
                raise RuntimeError("OAuth Expo carry changed prior public or role ACLs")
            if enabled:
                if not legacy_receipt or legacy_sql(f"SELECT {old_finish};") != "t" or legacy_sql(old_snapshot) != legacy_receipt:
                    raise RuntimeError("the migration changed a genuinely delivered carry receipt or its old ACK")
                print("ok - pre-migration delivery-only receipt acknowledges unchanged after migration", flush=True)
            result = subprocess.run(psql + ["-f", FIXTURE], env=env, timeout=25)
            if result.returncode:
                raise SystemExit(result.returncode)
            print("ok - mixed OAuth successor, adversarial proofs and next-window negative overlap", flush=True)
            subprocess.run(psql + ["-f", HERE / "jumia_native_oauth_order_carry_integration.sql"], check=True, env=env, timeout=25)
            print("ok - pre-existing delivered carry/finish integration suite, with Expo carry installed", flush=True)
            independent_ack(sql)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
