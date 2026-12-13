"""Test committed native contraction receipts in a disposable socket-only PG17 cluster."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from uuid import UUID

sys.dont_write_bytecode = True
from run_jumia_order_cross_window_overlap import HERE, MIGRATIONS, VAT_SCHEMA, VAT_TRIGGERS

FIXTURE = HERE / "jumia_native_order_contracted_selection.sql"
MIGRATION = MIGRATIONS / "20261203194000_jumia_native_order_contracted_selection.sql"


def independent_sessions(psql, env):
    def sql(statement):
        return subprocess.check_output(psql, input=statement, env=env, text=True, timeout=8).strip()

    seeded = json.loads(subprocess.check_output(
        psql + ["-v", "contract_prepare_sessions=1", "-f", FIXTURE], env=env, text=True, timeout=8,
    ))
    window, lease, proof, integration, first, unused = map(UUID, (
        seeded["window"], seeded["lease"], seeded["observation"],
        seeded["scope"]["integrationId"], seeded["first"], seeded["unused"],
    ))
    args = f"'{window}','{lease}','{proof}'"
    contract = f"SELECT jumia_order_private.contract_native_order_selection({args});"
    unchanged = f"""SELECT jsonb_build_array(to_jsonb(w),w.xmin::text,w.ctid::text,to_jsonb(l),l.xmin::text,l.ctid::text,
        to_jsonb(c),(SELECT count(*) FROM jumia_order_private.work_window WHERE integration_id='{integration}'),
        (SELECT count(*) FROM jumia_order_private.lease WHERE integration_id='{integration}'),
        (SELECT lease_id FROM jumia_order_private.native_observation_use WHERE observation_id='{proof}'))
      FROM jumia_order_private.work_window w JOIN jumia_order_private.lease l ON l.id=w.active_lease_id
      JOIN jumia_order_private.native_checkpoint c ON c.integration_id=w.integration_id WHERE w.id='{window}';"""
    prior = sql(unchanged)
    projected_mismatch = f"""BEGIN;
      CREATE FUNCTION pg_temp.shift_contracted_upper() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN NEW.upper_cursor:=NEW.upper_cursor+interval '1 second'; RETURN NEW; END $$;
      CREATE TRIGGER z_test_shift_contracted_upper BEFORE INSERT ON jumia_order_private.lease
        FOR EACH ROW EXECUTE FUNCTION pg_temp.shift_contracted_upper();
      DO $test$
      DECLARE provisional uuid; descriptor jsonb;
      BEGIN
        provisional:=jumia_order_private.contract_native_order_window({args});
        descriptor:=jumia_order_private.native_order_selection(provisional,provisional,'{proof}');
        IF descriptor->>'checkpoint' IS DISTINCT FROM '2004-05-06T07:40:10Z'
          THEN RAISE EXCEPTION 'fixture did not yield a projectable but mismatched successor'; END IF;
        IF NOT EXISTS(SELECT FROM jumia_order_private.work_window WHERE id='{window}' AND superseded_by=provisional)
          THEN RAISE EXCEPTION 'fixture did not provisionally supersede the predecessor'; END IF;
        RAISE SQLSTATE 'PZ702';
      EXCEPTION WHEN SQLSTATE 'PZ702' THEN NULL;
      END $test$;
      {contract}
      DROP TRIGGER z_test_shift_contracted_upper ON jumia_order_private.lease;
      COMMIT;"""
    if sql(projected_mismatch) or sql(unchanged) != prior:
        raise RuntimeError("projected mismatch did not restore the predecessor, successor counts and unused proof")

    # Simulate a caller with no response payload: the session commits, but its result is discarded.
    subprocess.run(psql, input="BEGIN;\n" + contract + "\nCOMMIT;\n", env=env, text=True,
                   stdout=subprocess.DEVNULL, check=True, timeout=8)
    if sql(f"SELECT jumia_order_private.contract_native_order_selection('{window}','{lease}','{unused}');"):
        raise RuntimeError("old generation issued another receipt with unused evidence after the result was lost")
    committed = f"""SELECT w.active_lease_id='{lease}' AND w.superseded_by=s.id AND s.id=s.active_lease_id
        AND s.id NOT IN ('{window}','{lease}') AND l.state='failed' AND u.lease_id=s.id
        AND s.lower_cursor='2004-05-06T07:10:09Z' AND n.prior_cursor='2004-05-06T07:20:09Z'
        AND n.upper_cursor='2004-05-06T07:40:09Z' AND c.completed_lease_id='{first}'
        AND NOT EXISTS(SELECT FROM jumia_order_private.native_observation_use WHERE observation_id='{unused}')
        AND (SELECT count(*) FROM jumia_order_private.work_window WHERE integration_id='{integration}')=3
      FROM jumia_order_private.work_window w JOIN jumia_order_private.lease l ON l.id=w.active_lease_id
      JOIN jumia_order_private.work_window s ON s.id=w.superseded_by AND s.integration_id='{integration}'
      JOIN jumia_order_private.lease n ON n.id=s.active_lease_id AND n.work_window_id=s.id
      JOIN jumia_order_private.native_observation_use u ON u.observation_id='{proof}'
      JOIN jumia_order_private.native_checkpoint c ON c.integration_id=w.integration_id WHERE w.id='{window}';"""
    if sql(committed) != "t":
        raise RuntimeError("the discarded result did not commit exactly one bounded successor and observation use")
    print("Separate sessions: projection mismatch rolled back; lost result left one committed successor")


def main():
    if sys.argv[1:] not in ([], ["--before-migration"]):
        raise SystemExit("usage: run_jumia_native_order_contracted_selection.py [--before-migration]")
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    with tempfile.TemporaryDirectory(prefix="jumia-contract-", dir="/tmp") as socket:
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
                "-c", """ALTER TABLE public.marketplace_integrations
                        ADD COLUMN access_token text, ADD COLUMN refresh_token text, ADD COLUMN token_expires_at timestamptz;
                        ALTER TABLE public.marketplace_integrations DROP CONSTRAINT marketplace_integrations_merchant_id_fkey;
                        ALTER TABLE public.marketplace_integrations ADD FOREIGN KEY (merchant_id)
                          REFERENCES public.merchants(id) ON DELETE CASCADE;""",
                "-f", MIGRATIONS / "20260626130058_replace_imported_order_items_rpc.sql",
                "-f", MIGRATIONS / "20260930160089_suppress_unchanged_tax_subtotal_rebuilds.sql",
                "-c", VAT_TRIGGERS,
            ]
            for name in (
                "20260627134638_preserve_imported_order_item_snapshots",
                "20261203114545_jumia_order_scheduler_storage",
                "20261203120000_jumia_order_scheduler_notification_receipt",
                "20261203121459_jumia_order_scheduler_notification_writer",
                "20261203172000_jumia_operational_oauth_family",
                "20261203180000_jumia_order_durable_window",
                "20261203180500_jumia_order_durable_window_execution",
                "20261203183000_jumia_operational_shop_observation",
                "20261203186000_jumia_order_cross_window_overlap",
                "20261203188000_jumia_order_cache_payload_binding",
                "20261203189000_jumia_native_order_checkpoint",
                "20261203191000_jumia_native_order_selection",
                "20261203193000_jumia_native_order_window_subdivision",
            ):
                setup.extend(["-f", MIGRATIONS / f"{name}.sql"])
            if not sys.argv[1:]:
                setup.extend(["-f", MIGRATION])
            subprocess.run(psql + setup + ["-f", FIXTURE], check=True, env=env, timeout=35)
            leftovers = subprocess.check_output(psql + ["-c", """
                SELECT (SELECT count(*) FROM jumia_order_private.native_checkpoint)
                     + (SELECT count(*) FROM jumia_order_private.native_observation_use)
                     + (SELECT count(*) FROM jumia_order_private.work_window)
                     + (SELECT count(*) FROM jumia_order_private.lease)
                     + (SELECT count(*) FROM jumia_operational_private.observation);"""],
                text=True, env=env, timeout=8)
            if leftovers.strip() != "0":
                raise RuntimeError("contract receipt replay fixture leaked synthetic rows")
            print("Exact contracted receipt and subsequent finish: fixture passed and rolled back")
            independent_sessions(psql, env)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
