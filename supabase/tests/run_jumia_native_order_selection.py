"""Run just the native issuance receipt suite in local, socket-only PostgreSQL 17."""

import os
from pathlib import Path
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
from run_jumia_order_cross_window_overlap import HERE, MIGRATIONS, VAT_SCHEMA, VAT_TRIGGERS


def main():
    if sys.argv[1:] not in ([], ["--before-migration"]):
        raise SystemExit("usage: run_jumia_native_order_selection.py [--before-migration]")
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5)
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version.strip()}")

    with tempfile.TemporaryDirectory(prefix="jumia-selection-", dir="/tmp") as socket:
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
            psql = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket,
                    "-U", "postgres", "-d", "postgres"]
            args = [
                "-f", HERE / "jumia_order_scheduler_storage_fixture.inc.sql",
                "-f", HERE / "jumia_order_durable_window_fixture.inc.sql",
                "-c", VAT_SCHEMA,
                "-c", """ALTER TABLE public.marketplace_integrations
                        ADD COLUMN access_token text, ADD COLUMN refresh_token text, ADD COLUMN token_expires_at timestamptz;
                        ALTER TABLE public.marketplace_integrations DROP CONSTRAINT marketplace_integrations_merchant_id_fkey;
                        ALTER TABLE public.marketplace_integrations ADD FOREIGN KEY (merchant_id)
                          REFERENCES public.merchants(id) ON DELETE CASCADE;""",
                "-f", MIGRATIONS / "20260626130058_replace_imported_order_items_rpc.sql",
                "-f", MIGRATIONS / "20260930160089_suppress_unchanged_tax_subtotal_rebuilds.sql",
                "-c", VAT_TRIGGERS,
                "-f", MIGRATIONS / "20260627134638_preserve_imported_order_item_snapshots.sql",
                "-f", MIGRATIONS / "20261203114545_jumia_order_scheduler_storage.sql",
                "-f", MIGRATIONS / "20261203120000_jumia_order_scheduler_notification_receipt.sql",
                "-f", MIGRATIONS / "20261203121459_jumia_order_scheduler_notification_writer.sql",
                "-f", MIGRATIONS / "20261203172000_jumia_operational_oauth_family.sql",
                "-f", MIGRATIONS / "20261203180000_jumia_order_durable_window.sql",
                "-f", MIGRATIONS / "20261203180500_jumia_order_durable_window_execution.sql",
                "-f", MIGRATIONS / "20261203183000_jumia_operational_shop_observation.sql",
                "-f", MIGRATIONS / "20261203186000_jumia_order_cross_window_overlap.sql",
                "-f", MIGRATIONS / "20261203188000_jumia_order_cache_payload_binding.sql",
                "-f", MIGRATIONS / "20261203189000_jumia_native_order_checkpoint.sql",
                "-f", MIGRATIONS / "20261203190000_jumia_completed_order_sample.sql",
            ]
            if not sys.argv[1:]:
                args.extend(["-f", MIGRATIONS / "20261203191000_jumia_native_order_selection.sql"])
            subprocess.run(psql + args + ["-f", HERE / "jumia_native_order_selection.sql"],
                           check=True, env=env, timeout=35)
            leftovers = subprocess.check_output(psql + ["-c", """
                SELECT (SELECT count(*) FROM jumia_order_private.native_checkpoint)
                     + (SELECT count(*) FROM jumia_order_private.native_observation_use)
                     + (SELECT count(*) FROM jumia_order_private.work_window)
                     + (SELECT count(*) FROM jumia_order_private.lease)
                     + (SELECT count(*) FROM jumia_operational_private.observation);"""],
                text=True, env=env, timeout=8)
            if leftovers.strip() != "0":
                raise RuntimeError("Native issuance receipt suite leaked fixture rows")
            print("Native issuance receipt: PostgreSQL 17 socket suite passed; fixture rolled back")
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
