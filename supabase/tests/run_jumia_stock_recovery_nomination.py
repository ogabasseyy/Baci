"""Exercise dormant stock recovery using only a disposable PG17 Unix socket."""

import os
from pathlib import Path
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
from run_jumia_automatic_stock_admission import ADMISSION
from run_jumia_native_stock_work_hint import HINT
from run_jumia_stock_issued_work import (
    CATALOG, FIXTURE, GENERATION, HANDOFF, ISSUED_WORK, ISSUER, MIGRATION,
    OBSERVATION, OAUTH, RECONCILIATION, SETTLEMENT_MIGRATION, SOURCE,
    STOCK_MIGRATION, TARGET_FENCE_MIGRATION, TRANSACTION_MIGRATION,
)

ROOT = Path(__file__).resolve().parents[2]


def main():
    filters = {"--smoke": "reuses only the exact retained NEW", "--revocation": "nomination is revoked"}
    args = sys.argv[1:]
    if args and (len(args) != 1 or args[0] not in filters):
        raise SystemExit("usage: run_jumia_stock_recovery_nomination.py [--smoke | --revocation]")
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C", "HOME": os.environ["HOME"]}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    with tempfile.TemporaryDirectory(prefix="stock-recovery-", dir="/tmp") as socket:
        data = socket + "/db"
        subprocess.run(
            ["initdb", "-D", data, "-U", "postgres", "-A", "trust", "--no-locale", "-E", "UTF8"],
            env=env, check=True, timeout=20, stdout=subprocess.DEVNULL,
        )
        ctl = ["pg_ctl", "-D", data, "-w", "-t", "15"]
        subprocess.run(
            ctl + ["start", "-l", socket + "/pg.log", "-o",
                   f"-k {socket} -c listen_addresses='' -c timezone=UTC -c statement_timeout=20s "
                   "-c cluster_name=jumia-stock-recovery-fixture"],
            env=env, check=True, timeout=20,
        )
        try:
            psql = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "postgres", "-d", "postgres"]
            subprocess.run(psql, input=FIXTURE + CATALOG, text=True, env=env, check=True, timeout=25)
            for migration in (MIGRATION, TRANSACTION_MIGRATION, STOCK_MIGRATION, OAUTH,
                              SETTLEMENT_MIGRATION, TARGET_FENCE_MIGRATION, SOURCE, HANDOFF, OBSERVATION,
                              GENERATION, RECONCILIATION, ISSUER, ISSUED_WORK, ADMISSION, HINT):
                subprocess.run(psql + ["-f", migration], env=env, check=True, timeout=25)
            test = ["pnpm", "--filter", "@baci/web", "exec", "vitest", "run",
                    "src/lib/jumia/web-stock-recovery-nomination.pg.test.ts", "--maxWorkers=1"]
            if args:
                test += ["-t", filters[args[0]]]
            subprocess.run(
                test, cwd=ROOT, env={**env, "JUMIA_STOCK_RECOVERY_TEST_SOCKET": socket},
                check=True, timeout=95,
            )
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], env=env, check=True, timeout=20)


if __name__ == "__main__":
    main()
