"""Exercise both real claim lanes on an isolated PG17 Unix socket."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
from run_jumia_native_oauth_order_carry_integration import (
    HERE, MIGRATIONS, VAT_SCHEMA, VAT_TRIGGERS, SELECTION, MANIFEST, EFFECT, NOTIFICATION, FINISH,
    RETAINED, READBACK, CARRY, INTEGRATION, FINISH_CARRY, SOURCES, check_pins, entitlement_definition, acl_snapshot,
)
EXPO = "20261203211000_jumia_order_expo_terminal"
SA_CARRY = "20261203212000_jumia_sa_expo_terminal_overlap"
OAUTH_CARRY = "20261203213000_jumia_oauth_expo_terminal_overlap"
RECEIPTS = "20261212100000_jumia_order_expo_receipts"


def main():
    if sys.argv[1:] not in ([], ["--before-migration"]):
        raise SystemExit("use --before-migration or no arguments")
    before = bool(sys.argv[1:])
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    prereqs = (SELECTION, MANIFEST, EFFECT, NOTIFICATION, FINISH, RETAINED, READBACK, CARRY, INTEGRATION, FINISH_CARRY)
    enabled = () if before else (EXPO, SA_CARRY, OAUTH_CARRY, RECEIPTS)
    check_pins(prereqs + enabled)
    with tempfile.TemporaryDirectory(prefix="jumia-expo-", dir="/tmp") as socket:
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
            setup.extend(["-c", """CREATE TABLE public.push_tokens(id uuid PRIMARY KEY, merchant_id uuid NOT NULL
                REFERENCES public.merchants(id),token text NOT NULL UNIQUE,app_type text NOT NULL,is_active boolean,
                platform text NOT NULL);"""])
            subprocess.run(psql + setup, check=True, env=env, timeout=35)
            if not before:
                acl = acl_snapshot(psql, env)
                for name in enabled:
                    subprocess.run(psql + ["-f", MIGRATIONS / f"{name}.sql"], check=True, env=env, timeout=8)
                if acl_snapshot(psql, env) != acl:
                    raise RuntimeError("Expo settlement changed pre-existing public or role ACLs")
            subprocess.run(psql + ["-f", HERE / "jumia_order_expo_terminal.sql"], check=True, env=env, timeout=35)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
