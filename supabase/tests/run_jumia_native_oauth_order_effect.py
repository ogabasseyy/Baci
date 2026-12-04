"""Exercise the fixed OAuth order effect on an isolated PostgreSQL 17 socket."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from uuid import UUID

sys.dont_write_bytecode = True
from run_jumia_native_oauth_order_checkpoint import entitlement_definition
from run_jumia_native_oauth_order_selection import MIGRATION as SELECTION, SOURCES, acl_snapshot
from run_jumia_order_cross_window_overlap import HERE, MIGRATIONS, VAT_SCHEMA, VAT_TRIGGERS

MANIFEST = "20261203202000_jumia_native_oauth_order_manifest"
EFFECT = "20261203203000_jumia_native_oauth_order_effect"
FIXTURE = HERE / "jumia_native_oauth_order_effect.sql"


def check_sessions(psql, env):
    def sql(query):
        return subprocess.check_output(psql + ["-c", query], env=env, text=True, timeout=8).strip()

    ng, ke = json.loads(subprocess.check_output(
        psql + ["-v", "oauth_effect_session_setup=1", "-f", FIXTURE],
        env=env, text=True, timeout=8,
    ))

    def literal(value):
        return "'" + value.replace("'", "''") + "'"

    def import_call(item):
        fields = ("leaseId", "orderId", "listingFingerprint", "projection", "items", "cacheFrame", "effectScope")
        args = [literal(item[k] if k in fields[:3] else json.dumps(item[k])) for k in fields]
        return "jumia_order_private.import_native_oauth_order_member_with_cache(" + ",".join(args) + ")"

    # First client commits, but its provisional/COMMIT output is deliberately discarded.
    call = import_call(ng)
    subprocess.run(psql + ["-c", f"BEGIN; SET LOCAL synchronous_commit=on; SELECT {call}; COMMIT;"],
                   check=True, env=env, timeout=8, stdout=subprocess.DEVNULL)
    window = UUID(ng["leaseId"])
    versions = f"""SELECT ROW(o.id,o.ctid,j.id,j.ctid,e.ctid,i.ctid)::text
      FROM jumia_order_private.native_oauth_order_effect e JOIN public.orders o ON o.id=e.canonical_id
      JOIN public.jumia_orders j ON j.id=e.cache_id JOIN public.order_items i ON i.order_id=o.id
      WHERE e.window_id='{window}' AND e.order_id={literal(ng['orderId'])};"""
    before = sql(versions)
    receipt = json.loads(sql(f"SELECT {call};"))
    canonical = UUID(receipt["canonicalId"])
    verify = f"jumia_order_private.lock_native_oauth_order_effect('{window}',{literal(ng['orderId'])},'{canonical}')"
    if not before or sql(versions) != before or receipt["jumiaOrderId"] != ng["orderId"] or sql(f"SELECT {verify};") != "t":
        raise RuntimeError("committed effect did not survive lost reply without rewrites")
    ke_call = import_call(ke)
    ke_canonical = UUID(json.loads(sql(f"SELECT {ke_call};"))["canonicalId"])
    ke_verify = f"jumia_order_private.lock_native_oauth_order_effect('{window}',{literal(ke['orderId'])},'{ke_canonical}')"
    if sql(f"SELECT {ke_verify};") != "t":
        raise RuntimeError("a second legitimate country could not share the manifest")
    sql(f"UPDATE public.order_items SET name=name WHERE order_id='{canonical}';")
    if sql(f"SELECT {verify}, {call} IS NULL;") != "f|t":
        raise RuntimeError("same-value physical line change preserved delivery or reopened import")
    sql(f"UPDATE public.jumia_orders SET status=status WHERE baci_order_id='{ke_canonical}';")
    if sql(f"SELECT {ke_verify}, {ke_call} IS NULL;") != "f|t":
        raise RuntimeError("same-value physical cache change preserved delivery or reopened import")
    print("Separate PG17 sessions: committed lost reply read back unchanged; physical drift held", flush=True)


def main():
    before = sys.argv[1:] == ["--before-migration"]
    if sys.argv[1:] and not before:
        raise SystemExit("usage: run_jumia_native_oauth_order_effect.py [--before-migration]")
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    with tempfile.TemporaryDirectory(prefix="jumia-oauth-effect-", dir="/tmp") as socket:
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
                "-c", """ALTER TABLE public.order_items ALTER COLUMN price TYPE numeric(10,2),
                    ALTER COLUMN line_extension_amount TYPE numeric(12,2);""",
                "-c", "ALTER TABLE public.merchants ADD COLUMN plan_expires_at timestamptz;",
                "-c", entitlement_definition(), "-c", VAT_SCHEMA,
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
            for name in SOURCES + (SELECTION, MANIFEST):
                args.extend(["-f", MIGRATIONS / (name + ".sql")])
            subprocess.run(psql + args, check=True, env=env, timeout=35)
            if not before:
                expected_acl = acl_snapshot(psql, env)
                subprocess.run(psql + ["-f", MIGRATIONS / (EFFECT + ".sql")], check=True, env=env, timeout=8)
                if acl_snapshot(psql, env) != expected_acl:
                    raise RuntimeError("effect migration changed pre-existing public functions, private lease or role ACLs")
                for suffix in ("order_cache_payload_binding", "native_oauth_order_manifest"):
                    subprocess.run(psql + ["-f", HERE / f"jumia_{suffix}.sql"], check=True, env=env, timeout=35)
            subprocess.run(psql + ["-f", FIXTURE], check=True, env=env, timeout=35)
            # Mirror only the later inbound carry FKs, after exercising the standalone trigger.
            subprocess.run(psql + ["-c", """
              CREATE TABLE jumia_order_private.native_oauth_order_carry (
                origin_window_id uuid, order_id text COLLATE "C",
                FOREIGN KEY (origin_window_id,order_id)
                  REFERENCES jumia_order_private.native_oauth_order_effect(window_id,order_id)
              );
              CREATE TABLE jumia_order_private.native_oauth_order_expo_carry (
                origin_window_id uuid, order_id text COLLATE "C",
                FOREIGN KEY (origin_window_id,order_id)
                  REFERENCES jumia_order_private.native_oauth_order_effect(window_id,order_id)
              );
            """, "-f", FIXTURE], check=True, env=env, timeout=35)
            check_sessions(psql, env)
            print("Native OAuth orders: atomic effects, immutable receipts, exact holds and existing SA behavior passed", flush=True)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
