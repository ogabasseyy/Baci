"""Verify same-generation OAuth readback on a disposable PG17 Unix socket."""

from hashlib import sha256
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
NOTIFICATION = "20261203204000_jumia_native_oauth_order_notification"
MIGRATION = "20261203207000_jumia_native_oauth_order_manifest_readback"
FIXTURE = HERE / "jumia_native_oauth_order_manifest_readback.sql"
REGISTRY = HERE.parents[1] / "apps/web/tools/db/replay-registry"


def independent_sessions(psql, env):
    def sql(statement):
        return subprocess.check_output(psql, input=statement, text=True, env=env, timeout=10).strip()

    def commit_discard(statement):
        subprocess.run(psql, input=f"BEGIN; SET LOCAL synchronous_commit=on; SELECT {statement}; COMMIT;",
                       text=True, stdout=subprocess.DEVNULL, env=env, check=True, timeout=10)

    def literal(value):
        return "'" + value.replace("'", "''") + "'"

    setup = json.loads(subprocess.check_output(
        psql + ["-v", "oauth_readback_session_setup=1", "-f", FIXTURE], text=True, env=env, timeout=10,
    ))
    first, second = setup["imports"]

    def import_call(item):
        bindings = ("leaseId", "orderId", "listingFingerprint", "projection", "items", "cacheFrame", "effectScope")
        values = [literal(item[k] if k in bindings[:3] else json.dumps(item[k])) for k in bindings]
        return "jumia_order_private.import_native_oauth_order_member_with_cache(" + ",".join(values) + ")"

    request = setup["request"]
    lease = UUID(request["leaseId"])
    readback = "jumia_order_private.read_back_native_oauth_order_manifest(" + literal(json.dumps(request)) + ")"
    expected = {**request, "status": "ready", "members": [
        {**item, "status": "pending"} for item in request["members"]
    ]}
    hashes = """SELECT jsonb_build_array(
        (SELECT jsonb_agg(ROW(t.xmin,t.ctid,to_jsonb(t))::text ORDER BY t.id) FROM public.orders t),
        (SELECT jsonb_agg(ROW(t.xmin,t.ctid,to_jsonb(t))::text ORDER BY t.id) FROM public.order_items t),
        (SELECT jsonb_agg(ROW(t.xmin,t.ctid,to_jsonb(t))::text ORDER BY t.id) FROM public.jumia_orders t),
        (SELECT jsonb_agg(ROW(t.xmin,t.ctid,to_jsonb(t))::text ORDER BY t.id) FROM jumia_order_private.work_window t),
        (SELECT jsonb_agg(ROW(t.xmin,t.ctid,to_jsonb(t))::text ORDER BY t.id) FROM jumia_order_private.lease t),
        (SELECT jsonb_agg(ROW(t.xmin,t.ctid,to_jsonb(t))::text ORDER BY t.order_id) FROM jumia_order_private.work_member t),
        (SELECT jsonb_agg(ROW(t.xmin,t.ctid,to_jsonb(t))::text ORDER BY t.order_id) FROM jumia_order_private.work_import t),
        (SELECT jsonb_agg(ROW(t.xmin,t.ctid,to_jsonb(t))::text ORDER BY t.order_id) FROM jumia_order_private.native_oauth_order_effect t),
        (SELECT jsonb_agg(ROW(t.xmin,t.ctid,to_jsonb(t))::text ORDER BY t.attempt_id) FROM jumia_order_private.native_oauth_notification_attempt t),
        (SELECT jsonb_agg(ROW(t.xmin,t.ctid,to_jsonb(t))::text ORDER BY t.attempt_id) FROM jumia_order_private.native_oauth_notification_delivery t),
        (SELECT jsonb_agg(ROW(t.xmin,t.ctid,to_jsonb(t))::text ORDER BY t.integration_id) FROM jumia_order_private.native_checkpoint t));"""
    commit_discard(import_call(first))
    snapshot = sha256(sql(hashes).encode()).digest()
    if json.loads(sql(f"SELECT {readback};")) != expected:
        raise RuntimeError("discarded committed import prevented exact same-generation readback")
    canonical = UUID(json.loads(sql(f"SELECT {import_call(first)};"))["canonicalId"])
    if sha256(sql(hashes).encode()).digest() != snapshot:
        raise RuntimeError("readback or exact import replay changed physical data")
    commit_discard(import_call(second))
    binding = f"'{lease}', {literal(first['orderId'])}, '{canonical}'"
    claim = f"jumia_order_private.claim_native_oauth_order_notification({binding})"
    commit_discard(claim)
    before = sha256(sql(hashes).encode()).digest()
    if json.loads(sql(f"SELECT {readback};")) != expected or sql(f"SELECT {claim} IS NULL;") != "t":
        raise RuntimeError("discarded claim did not remain pending without a second permit")
    if sha256(sql(hashes).encode()).digest() != before:
        raise RuntimeError("pending receipt readback changed physical data")
    attempt = UUID(sql("SELECT attempt_id FROM jumia_order_private.native_oauth_notification_attempt;"))
    commit_discard(f"jumia_order_private.confirm_native_oauth_order_notification({binding},'{attempt}')")
    before = sha256(sql(hashes).encode()).digest()
    if json.loads(sql(f"SELECT {readback};")) != expected or json.loads(sql(f"SELECT {claim};")) != {"status": "delivered"}:
        raise RuntimeError("discarded confirmed delivery did not remain observable without a permit")
    if sha256(sql(hashes).encode()).digest() != before:
        raise RuntimeError("confirmed receipt readback changed physical data")
    print("Independent PG17 sessions: discarded committed import/claim/confirm recovered without changing data or sending", flush=True)


def main():
    before = sys.argv[1:] == ["--before-migration"]
    if sys.argv[1:] and not before:
        raise SystemExit("usage: run_jumia_native_oauth_order_manifest_readback.py [--before-migration]")
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], text=True, env=env, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    with tempfile.TemporaryDirectory(prefix="oauth-rb-", dir="/tmp") as socket:
        data = socket + "/db"
        log = Path(socket) / "postgres.log"
        subprocess.run(["initdb", "-D", data, "-A", "trust", "-U", "postgres", "--no-locale", "-E", "UTF8"],
                       check=True, env=env, timeout=20, stdout=subprocess.DEVNULL)
        ctl = ["pg_ctl", "-D", data, "-w", "-t", "15"]
        subprocess.run(ctl + ["start", "-l", log, "-o",
                              f"-k {socket} -c listen_addresses='' -c timezone=UTC -c statement_timeout=14s"],
                       check=True, env=env, timeout=20)
        try:
            psql = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "postgres", "-d", "postgres"]
            work = [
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
            for name in SOURCES + (SELECTION, MANIFEST, EFFECT, NOTIFICATION):
                source = MIGRATIONS / (name + ".sql")
                if name in (MANIFEST, EFFECT, NOTIFICATION):
                    pin = (REGISTRY / name / "pending-sources.txt").read_text().strip().split()
                    if pin != [sha256(source.read_bytes()).hexdigest(), source.name]:
                        raise RuntimeError(f"Unpinned prerequisite: {source.name}")
                work.extend(["-f", source])
            subprocess.run(psql + work, check=True, env=env, timeout=35)
            if not before:
                acl = acl_snapshot(psql, env)
                subprocess.run(psql + ["-f", MIGRATIONS / (MIGRATION + ".sql")], check=True, env=env, timeout=10)
                if acl_snapshot(psql, env) != acl:
                    raise RuntimeError("readback migration changed existing public/lease/role ACLs")
            subprocess.run(psql + ["-f", FIXTURE], check=True, env=env, timeout=15)
            subprocess.run(psql + ["-f", HERE / "jumia_order_cache_payload_binding.sql"],
                           check=True, env=env, timeout=15)
            independent_sessions(psql, env)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
