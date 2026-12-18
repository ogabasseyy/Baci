"""Authorized stock renewal on a fresh Unix-socket-only disposable cluster."""
import os
from pathlib import Path
import subprocess
import tempfile

from run_jumia_stock_source_frame import (
    CATALOG, FIXTURE, HANDOFF, MIGRATION, OAUTH, SETTLEMENT_MIGRATION, SOURCE, STOCK_MIGRATION,
    TARGET_FENCE_MIGRATION, TRANSACTION_MIGRATION,
)

HERE = Path(__file__).resolve().parent
MIGRATIONS = HERE.parent / "migrations"
OBSERVATION = MIGRATIONS / "20261203183000_jumia_operational_shop_observation.sql"
GENERATION = MIGRATIONS / "20261203184000_jumia_stock_generation_state.sql"
RECONCILIATION = MIGRATIONS / "20261203185000_jumia_stock_authorized_reconciliation.sql"


def main():
    env = {key: value for key, value in os.environ.items() if not key.startswith("PG")}
    with tempfile.TemporaryDirectory(prefix="stock-reconcile-", dir="/tmp") as socket:
        data = socket + "/db"
        subprocess.run(
            ["initdb", "-D", data, "-U", "postgres", "-A", "trust", "--no-locale", "-E", "UTF8"],
            env=env, check=True, stdout=subprocess.DEVNULL,
        )
        ctl = ["pg_ctl", "-D", data, "-w"]
        subprocess.run(
            ctl + ["start", "-l", socket + "/pg.log", "-o", f"-k {socket} -c listen_addresses=''"],
            env=env, check=True,
        )
        try:
            def sql(statement):
                subprocess.run(
                    ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "postgres", "-d", "postgres"],
                    input=statement, text=True, env=env, check=True, timeout=20,
                )

            sql(FIXTURE + CATALOG)
            for migration in (MIGRATION, TRANSACTION_MIGRATION, STOCK_MIGRATION, OAUTH,
                              SETTLEMENT_MIGRATION, TARGET_FENCE_MIGRATION, SOURCE, HANDOFF,
                              OBSERVATION, GENERATION, RECONCILIATION):
                sql(migration.read_text())
            sql((HERE / "jumia_stock_authorized_reconciliation.sql").read_text())
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], env=env, check=True)


if __name__ == "__main__":
    main()
