"""Exercise native order subdivision in disposable Unix-socket PostgreSQL 17."""

import os
from pathlib import Path
import select
import subprocess
import sys
import tempfile
from uuid import UUID

sys.dont_write_bytecode = True
from run_jumia_order_cross_window_overlap import HERE, MIGRATIONS, VAT_SCHEMA, VAT_TRIGGERS

MIGRATION = MIGRATIONS / "20261203193000_jumia_native_order_window_subdivision.sql"
FIXTURE = HERE / "jumia_native_order_window_subdivision.sql"


def contention(psql, env):
    result = subprocess.check_output(
        psql + ["-v", "subdivision_prepare_contention=1", "-f", FIXTURE],
        env=env, text=True, timeout=8,
    )
    lease, observation = [str(UUID(part)) for part in result.strip().split("|")]

    def sql(statement):
        return subprocess.check_output(psql, input=statement, env=env, text=True, timeout=5).strip()

    contract = f"SELECT jumia_order_private.contract_native_order_window('{lease}','{lease}','{observation}');"
    unchanged = f"""SELECT w.superseded_by IS NULL AND w.active_lease_id='{lease}' AND l.state='open'
      AND c.completed_lease_id IS NULL AND c.completed_cursor IS NULL
      AND NOT EXISTS (SELECT FROM jumia_order_private.native_observation_use WHERE observation_id='{observation}')
      FROM jumia_order_private.work_window w JOIN jumia_order_private.lease l ON l.id=w.active_lease_id
      JOIN jumia_order_private.native_checkpoint c ON c.integration_id=l.integration_id WHERE w.id='{lease}';"""
    with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env) as held:
        try:
            held.stdin.write("BEGIN;\n" + contract + "\n")
            held.stdin.flush()
            if not select.select([held.stdout], [], [], 5)[0]:
                raise RuntimeError("contending transaction did not produce a successor")
            UUID(held.stdout.readline().strip())
            if sql(contract) or sql(unchanged) != "t":
                raise RuntimeError("contending session observed a retirement, use, or successor before commit")
            held.communicate("ROLLBACK;\n", timeout=5)
            if held.returncode:
                raise RuntimeError("contending transaction could not roll back")
        finally:
            if held.poll() is None:
                held.kill()
                held.wait(timeout=5)
    if sql(unchanged) != "t":
        raise RuntimeError("rollback did not preserve original native coverage and unused proof")
    successor = str(UUID(sql(contract)))
    if sql(contract):
        raise RuntimeError("the same predecessor/observation produced a second successor")
    if sql(f"""SELECT w.superseded_by='{successor}' AND l.state='failed' AND c.completed_cursor IS NULL
      AND u.lease_id='{successor}'
      FROM jumia_order_private.work_window w JOIN jumia_order_private.lease l ON l.id=w.active_lease_id
      JOIN jumia_order_private.native_checkpoint c ON c.integration_id=l.integration_id
      JOIN jumia_order_private.native_observation_use u ON u.observation_id='{observation}' WHERE w.id='{lease}';""") != "t":
        raise RuntimeError("committed subdivision did not bind the single exact observation")
    print("Separate sessions: predecessor locked, rollback left proof unused, exactly one successor committed")


def main():
    if sys.argv[1:] not in ([], ["--before-migration"]):
        raise SystemExit("usage: run_jumia_native_order_window_subdivision.py [--before-migration]")
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    with tempfile.TemporaryDirectory(prefix="jumia-subdivide-", dir="/tmp") as socket:
        data = socket + "/db"
        log = Path(socket) / "postgres.log"
        subprocess.run(["initdb", "-D", data, "-A", "trust", "-U", "postgres", "--no-locale", "-E", "UTF8"],
                       check=True, env=env, timeout=20, stdout=subprocess.DEVNULL)
        ctl = ["pg_ctl", "-D", data, "-w", "-t", "15"]
        try:
            subprocess.run(ctl + ["start", "-l", log, "-o",
                                  f"-k {socket} -c listen_addresses='' -c timezone=UTC -c statement_timeout=12s"],
                           check=True, env=env, timeout=20)
        except subprocess.CalledProcessError:
            if log.exists():
                print(log.read_text(), file=sys.stderr)
            raise
        try:
            psql = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "postgres", "-d", "postgres"]
            setup = [
                "-f", HERE / "jumia_order_scheduler_storage_fixture.inc.sql",
                "-f", HERE / "jumia_order_durable_window_fixture.inc.sql",
                "-c", VAT_SCHEMA,
                "-c", """ALTER TABLE public.merchants ALTER COLUMN email SET NOT NULL,
                        ADD FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
                        ALTER TABLE public.jumia_authorizations ALTER COLUMN client_key_hash SET NOT NULL,
                          ALTER COLUMN credential_ciphertext SET NOT NULL;
                        ALTER TABLE public.marketplace_integrations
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
            ]
            if not sys.argv[1:]:
                setup.extend(["-f", MIGRATION])
            subprocess.run(psql + setup + ["-f", FIXTURE], check=True, env=env, timeout=35)
            leftovers = subprocess.check_output(psql + ["-c", """
                SELECT (SELECT count(*) FROM jumia_order_private.native_checkpoint)
                     + (SELECT count(*) FROM jumia_order_private.native_observation_use)
                     + (SELECT count(*) FROM jumia_order_private.native_order_read_pressure)
                     + (SELECT count(*) FROM jumia_order_private.work_window)
                     + (SELECT count(*) FROM jumia_order_private.lease)
                     + (SELECT count(*) FROM jumia_operational_private.observation);"""],
                text=True, env=env, timeout=8)
            if leftovers.strip() != "0":
                raise RuntimeError("transactional subdivision fixture leaked rows")
            contention(psql, env)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
