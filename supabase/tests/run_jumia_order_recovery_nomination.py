"""Order recovery contract on an isolated disposable PostgreSQL 17 Unix socket."""

from hashlib import sha256
import os
from pathlib import Path
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
from run_jumia_native_oauth_order_checkpoint import entitlement_definition
from run_jumia_native_oauth_order_selection import MIGRATION as SELECTION, SOURCES
from run_jumia_order_cross_window_overlap import HERE, MIGRATIONS, VAT_SCHEMA, VAT_TRIGGERS

ROOT = HERE.parents[1]
REGISTRY = ROOT / "apps/web/tools/db/replay-registry"
OAUTH = (
    SELECTION,
    "20261203202000_jumia_native_oauth_order_manifest",
    "20261203203000_jumia_native_oauth_order_effect",
    "20261203204000_jumia_native_oauth_order_notification",
    "20261203205001_jumia_native_oauth_order_finish",
    "20261203206000_jumia_native_oauth_order_retained_selection",
    "20261203207000_jumia_native_oauth_order_manifest_readback",
)
ROLLOVER = (
    "20261203208000_jumia_native_oauth_order_carry",
    "20261203209000_jumia_native_oauth_order_carry_integration",
    "20261203210000_jumia_native_oauth_order_carry_finish",
)


def main():
    args = sys.argv[1:]
    sa_only = args == ["--sa-only"]
    rollover = args == ["--rollover"]
    if args and not sa_only and not rollover and not (len(args) == 2 and args[0] == "-t"):
        raise SystemExit("usage: run_jumia_order_recovery_nomination.py [--sa-only | --rollover | -t <name>]")
    pinned_sources = (() if sa_only else OAUTH) + (ROLLOVER if rollover else ())
    env = {"PATH": os.environ["PATH"], "HOME": os.environ["HOME"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    with tempfile.TemporaryDirectory(prefix="order-recovery-", dir="/tmp") as socket:
        data = socket + "/db"
        ctl = ["pg_ctl", "-D", data, "-w", "-t", "15"]
        subprocess.run(["initdb", "-D", data, "-U", "postgres", "-A", "trust", "--no-locale", "-E", "UTF8"],
                       env=env, check=True, timeout=20, stdout=subprocess.DEVNULL)
        subprocess.run(ctl + ["start", "-l", socket + "/pg.log", "-o",
                              f"-k {socket} -c listen_addresses='' -c timezone=UTC -c statement_timeout=20s "
                              "-c cluster_name=jumia-order-recovery-fixture"],
                       env=env, check=True, timeout=20)
        try:
            psql = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "postgres", "-d", "postgres"]
            setup = [
                "-f", HERE / "jumia_order_scheduler_storage_fixture.inc.sql",
                "-f", HERE / "jumia_order_durable_window_fixture.inc.sql",
                "-c", """ALTER TABLE public.order_items ALTER COLUMN price TYPE numeric(10,2),
                    ALTER COLUMN line_extension_amount TYPE numeric(12,2);
                    ALTER TABLE public.merchants ADD COLUMN plan_expires_at timestamptz;""",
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
            for name in SOURCES + pinned_sources:
                source = MIGRATIONS / (name + ".sql")
                if name in pinned_sources:
                    payload = source.read_bytes()
                    pin = (REGISTRY / name / "pending-sources.txt").read_text().strip().split()
                    if pin != [sha256(payload).hexdigest(), source.name]:
                        raise RuntimeError(f"Unpinned prerequisite: {source.name}")
                    print(f"Verified disposable source {name} {pin[0]}", flush=True)
                    # Apply the exact verified bytes, not a mutable worktree pathname.
                    source = Path(socket) / source.name
                    source.write_bytes(payload)
                setup.extend(["-f", source])
            subprocess.run(psql + setup, env=env, check=True, timeout=35)
            suite = "rollover" if rollover else "nomination"
            tests = ["pnpm", "--filter", "@baci/web", "exec", "vitest", "run",
                     f"src/lib/jumia/web-order-recovery-{suite}.pg.test.ts", "--maxWorkers=1"]
            tests += ["-t", "Self Authorization"] if sa_only else ([] if rollover else args)
            subprocess.run(tests, cwd=ROOT, env={**env, "JUMIA_ORDER_RECOVERY_TEST_SOCKET": socket},
                           check=True, timeout=110)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], env=env, check=True, timeout=20)


if __name__ == "__main__":
    main()
