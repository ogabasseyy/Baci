"""Run only the generation contract in a fresh socket-only PostgreSQL cluster."""
import os
from pathlib import Path
import subprocess
import tempfile

from run_jumia_stock_source_frame import (
    CATALOG,
    FIXTURE,
    HANDOFF,
    MIGRATION,
    OAUTH,
    SETTLEMENT_MIGRATION,
    SOURCE,
    STOCK_MIGRATION,
    TARGET_FENCE_MIGRATION,
    TRANSACTION_MIGRATION,
)

HERE = Path(__file__).resolve().parent
GENERATION = HERE.parent / "migrations/20261203184000_jumia_stock_generation_state.sql"


def main():
    env = {key: value for key, value in os.environ.items() if not key.startswith("PG")}
    with tempfile.TemporaryDirectory(prefix="jumia-generation-", dir="/tmp") as socket:
        data = socket + "/db"
        subprocess.run(["initdb", "-D", data, "-U", "postgres", "-A", "trust", "--no-locale", "-E", "UTF8"],
                       env=env, check=True, stdout=subprocess.DEVNULL)
        ctl = ["pg_ctl", "-D", data, "-w"]
        subprocess.run(ctl + ["start", "-l", socket + "/pg.log", "-o", f"-k {socket} -c listen_addresses=''"],
                       env=env, check=True)
        try:
            def sql(statement):
                subprocess.run(["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket,
                                "-U", "postgres", "-d", "postgres"], input=statement,
                               text=True, env=env, check=True, timeout=20)

            sql(FIXTURE + CATALOG)
            for migration in (MIGRATION, TRANSACTION_MIGRATION, STOCK_MIGRATION, OAUTH, SETTLEMENT_MIGRATION,
                              TARGET_FENCE_MIGRATION, SOURCE, HANDOFF):
                sql(migration.read_text())
            sql("""
                WITH fixture AS (
                  INSERT INTO jumia_stock_private.batch(id,lease_id,proof_id,lease_until,proof_until,environment,
                    merchant_id,integration_id,shop_id,marketplace_key,connection_type,credential_revision,payload_sha256)
                  VALUES(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),clock_timestamp()+interval '1 hour',
                    clock_timestamp()+interval '30 minutes','staging',gen_random_uuid(),gen_random_uuid(),
                    gen_random_uuid(),'jumia-ng','oauth',1,sha256('historical fixture'::bytea)) RETURNING id
                ) INSERT INTO jumia_stock_private.dispatch_receipt(batch_id,attempt_id,authority_id,wire_sha256)
                  SELECT id,gen_random_uuid(),gen_random_uuid(),sha256('historical fixture'::bytea) FROM fixture;
            """)
            sql(GENERATION.read_text())
            sql("""
                DO $$ BEGIN
                  ASSERT (SELECT count(*)=1 AND count(dispatch_generation)=0 FROM jumia_stock_private.dispatch_receipt),
                    'migration filled in an unknowable historical dispatch order';
                END $$;
            """)
            sql((HERE / "jumia_stock_generation_state.sql").read_text())
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], env=env, check=True)


if __name__ == "__main__":
    main()
