"""Run synthetic automatic stock admission in disposable socket-only PostgreSQL 17."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile

from run_jumia_stock_authorized_reconciliation import (
    CATALOG, FIXTURE, GENERATION, HANDOFF, MIGRATION, OAUTH, OBSERVATION,
    SETTLEMENT_MIGRATION, SOURCE, STOCK_MIGRATION, TARGET_FENCE_MIGRATION,
    TRANSACTION_MIGRATION,
)
from run_jumia_stock_target_issuance import ISSUER

HERE = Path(__file__).resolve().parent
ADMISSION = HERE.parent / "migrations/20261203197000_jumia_automatic_stock_admission.sql"
DISCARDED_ACK_CHECK = """
SET plpgsql.check_asserts=on;
DO $$ DECLARE
  b jumia_stock_private.batch; peer jumia_stock_private.batch; r jumia_stock_private.dispatch_receipt;
  n numeric:=floor(extract(epoch FROM clock_timestamp())); wire text;
BEGIN
  SELECT * INTO STRICT b FROM jumia_stock_private.batch WHERE state='unknown';
  SELECT * INTO STRICT r FROM jumia_stock_private.dispatch_receipt WHERE batch_id=b.id;
  SELECT q.* INTO STRICT peer FROM jumia_stock_private.batch q
    JOIN jumia_stock_private.source_approval a ON a.batch_id=q.id
    WHERE a.receipt_sha256=sha256('synthetic competing peer'::bytea);
  wire:=encode(r.wire_sha256,'hex');
  ASSERT b.attempt_id=r.attempt_id AND EXISTS(SELECT FROM jumia_quota_private.slots WHERE jti=b.quota_jti);
  ASSERT clock_timestamp()<least(b.proof_until,peer.proof_until),'ACK denial must be tested before either proof expires';
  ASSERT jumia_stock_private.read_stock_generation_state(peer.id,r.authority_id)#>>'{members,0,reason}'='unresolved';
  ASSERT jumia_stock_private.commit_automatic_stock_attempt(b.id,b.lease_id,b.proof_id,r.authority_id,
    gen_random_uuid(),n,n+15,wire) IS NULL,'discarding the commit ACK released a second attempt';
  ASSERT jumia_stock_private.commit_automatic_stock_attempt(peer.id,peer.lease_id,peer.proof_id,r.authority_id,
    gen_random_uuid(),n,n+15,wire) IS NULL,'a competing batch released an attempt after a discarded ACK';
  ASSERT (SELECT count(*)=1 FROM jumia_stock_private.batch WHERE state='unknown');
  ASSERT (SELECT count(*)=2 FROM jumia_stock_private.dispatch_receipt);
  ASSERT (SELECT count(*)=2 FROM jumia_quota_private.slots);
  ASSERT NOT EXISTS(SELECT FROM jumia_stock_private.batch_member WHERE batch_id=peer.id);
END $$;
SELECT 'ok - separate PG17 session held both exact replay and competing source after discarded commit ACK';
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--unguarded-admission", action="store_true",
                        help="red control: use the real 182000 writer without a generation gate")
    args = parser.parse_args()
    env = {key: value for key, value in os.environ.items() if not key.startswith("PG")}
    version = subprocess.check_output(["postgres", "--version"], text=True, env=env).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        parser.error("put PostgreSQL 17 binaries first on PATH")
    print(version, flush=True)
    with tempfile.TemporaryDirectory(prefix="stock-auto-", dir="/tmp") as socket:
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
                return subprocess.run(
                    ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "postgres", "-d", "postgres"],
                    input=statement, text=True, env=env, timeout=20,
                ).returncode

            migrations = (MIGRATION, TRANSACTION_MIGRATION, STOCK_MIGRATION, OAUTH, SETTLEMENT_MIGRATION,
                          TARGET_FENCE_MIGRATION, SOURCE, HANDOFF, OBSERVATION, GENERATION, ISSUER)
            sql_setup = [FIXTURE + CATALOG, *(migration.read_text() for migration in migrations)]
            if args.unguarded_admission:
                # Clone only the real 182000 function and its ACL, under the
                # new name. Production SQL and table definitions stay untouched.
                legacy = "commit_source_stock_attempt"
                entry = f"CREATE FUNCTION jumia_stock_private.{legacy}("
                sql_setup.append("BEGIN;\n" + entry + HANDOFF.read_text().split(entry, 1)[1])
                sql_setup[-1] = sql_setup[-1].replace(legacy, "commit_automatic_stock_attempt")
            else:
                sql_setup.append(ADMISSION.read_text())
            for statement in sql_setup:
                if code := sql(statement):
                    return code

            checks = (HERE / "jumia_automatic_stock_admission.sql").read_text()
            if code := sql(checks):
                return code
            if code := sql("SET test.automatic_stock_commit='on';\n" + checks):
                return code
            return sql(DISCARDED_ACK_CHECK)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], env=env, check=True)


if __name__ == "__main__":
    raise SystemExit(main())
