"""Test synthetic stock lifecycle SQL in a fresh disposable Unix-socket-only cluster."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from run_jumia_automatic_stock_admission import ADMISSION
from run_jumia_stock_authorized_reconciliation import (
    CATALOG, FIXTURE, GENERATION, HANDOFF, MIGRATION, OAUTH, OBSERVATION,
    RECONCILIATION, SETTLEMENT_MIGRATION, SOURCE, STOCK_MIGRATION,
    TARGET_FENCE_MIGRATION, TRANSACTION_MIGRATION,
)
from run_jumia_stock_target_issuance import ISSUER

HERE = Path(__file__).resolve().parent
ISSUED_WORK = HERE.parent / "migrations/20261203192000_jumia_stock_issued_work.sql"


def main():
    env = {key: value for key, value in os.environ.items() if not key.startswith("PG")}
    with tempfile.TemporaryDirectory(prefix="stock-issued-", dir="/tmp") as socket:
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
                              OBSERVATION, GENERATION, RECONCILIATION, ISSUER):
                sql(migration.read_text())
            if "--before-migration" not in sys.argv:
                sql(ISSUED_WORK.read_text())
            if "--web-only" not in sys.argv:
                sql((HERE / "jumia_stock_issued_work.sql").read_text())
            if "--web" in sys.argv or "--web-only" in sys.argv:
                sql(ADMISSION.read_text())
                subprocess.run(
                    ["pnpm", "--filter", "@baci/web", "exec", "vitest", "run",
                     "src/lib/jumia/web-stock-lifecycle.pg.test.ts", "--maxWorkers=1"],
                    cwd=HERE.parent.parent, env={**env, "JUMIA_STOCK_ISSUED_TEST_SOCKET": socket},
                    check=True, timeout=40,
                )
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], env=env, check=True)


if __name__ == "__main__":
    main()
