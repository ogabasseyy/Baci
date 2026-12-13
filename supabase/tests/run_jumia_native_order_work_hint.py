"""Replay native order work hints in a disposable, socket-only PostgreSQL 17 cluster."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from uuid import UUID

sys.dont_write_bytecode = True
from run_jumia_native_order_contracted_selection import FIXTURE as CONTRACT_FIXTURE
from run_jumia_order_cross_window_overlap import HERE, MIGRATIONS, VAT_SCHEMA, VAT_TRIGGERS

FIXTURE = HERE / "jumia_native_order_work_hint.sql"
MIGRATION = MIGRATIONS / "20261203196000_jumia_native_order_work_hint.sql"


def independent_sessions(psql, env):
    def sql(statement):
        return subprocess.check_output(psql, input=statement, env=env, text=True, timeout=8).strip()

    seeded = json.loads(subprocess.check_output(
        psql + ["-v", "contract_prepare_sessions=1", "-f", CONTRACT_FIXTURE],
        env=env, text=True, timeout=8,
    ))
    window, lease, proof, integration = map(UUID, (
        seeded["window"], seeded["lease"], seeded["observation"], seeded["scope"]["integrationId"],
    ))
    call = f"jumia_order_private.read_native_order_work_hint('{integration}')"
    contract = f"jumia_order_private.contract_native_order_selection('{window}','{lease}','{proof}')"
    snapshot = f"""
      SELECT jsonb_build_array(
        (SELECT jsonb_agg(jsonb_build_array(to_jsonb(w),w.xmin::text,w.ctid::text) ORDER BY w.id)
          FROM jumia_order_private.work_window w WHERE w.integration_id='{integration}'),
        (SELECT jsonb_agg(jsonb_build_array(to_jsonb(l),l.xmin::text,l.ctid::text) ORDER BY l.id)
          FROM jumia_order_private.lease l WHERE l.integration_id='{integration}'),
        (SELECT jsonb_agg(jsonb_build_array(to_jsonb(u),u.xmin::text,u.ctid::text) ORDER BY u.observation_id)
          FROM jumia_order_private.native_observation_use u),
        (SELECT jsonb_agg(jsonb_build_array(to_jsonb(c),c.xmin::text,c.ctid::text))
          FROM jumia_order_private.native_checkpoint c WHERE c.integration_id='{integration}'),
        (SELECT count(*) FROM jumia_operational_private.observation),
        (SELECT count(*) FROM jumia_order_private.native_order_read_pressure));"""

    def hint():
        # A hint must also work in a read-only transaction, without issuing or locking a lease.
        value = sql(f"BEGIN READ ONLY; SELECT {call}; COMMIT;")
        return json.loads(value) if value else None

    expected_predecessor = {"kind": "contract", "windowId": str(window), "leaseId": str(lease)}
    before = sql(snapshot)
    if hint() != expected_predecessor:
        raise RuntimeError("overflow did not select the exact predecessor")
    if sql(f"BEGIN; SELECT {contract} IS NOT NULL; ROLLBACK;") != "t":
        raise RuntimeError("rollback fixture did not actually issue a provisional successor")
    if hint() != expected_predecessor or sql(snapshot) != before:
        raise RuntimeError("rolled-back contraction changed the retained generation or native rows")
    print("Separate sessions: rolled-back 194000 response retained the exact overflow predecessor", flush=True)

    # Separate acknowledgement-loss case: commit the real operation without reading its response.
    subprocess.run(psql, input=f"BEGIN; SELECT {contract}; COMMIT;",
                   env=env, text=True, stdout=subprocess.DEVNULL, check=True, timeout=8)
    successor = UUID(sql(f"SELECT superseded_by FROM jumia_order_private.work_window WHERE id='{window}';"))
    if successor in (window, lease):
        raise RuntimeError("committed contraction did not replace the predecessor")
    committed = sql(snapshot)
    if hint() is not None or sql(snapshot) != committed:
        raise RuntimeError("live committed successor should hold without changes, not reopen or retry")
    # Expire the synthetic successor without changing the ordering of the two openings.
    sql(f"""UPDATE jumia_order_private.lease SET opened_at=opened_at-interval '1 minute',
      expires_at=expires_at-interval '1 minute' WHERE id IN ('{lease}','{successor}');""")
    expired = sql(snapshot)
    if hint() != {"kind": "renew", "windowId": str(successor), "leaseId": str(successor)} or sql(snapshot) != expired:
        raise RuntimeError("expired retained successor was not rediscovered exactly or hint mutated rows")
    print("Separate sessions: discarded committed response held live successor, then hinted its exact renewal", flush=True)


def main():
    if sys.argv[1:] not in ([], ["--before-migration"]):
        raise SystemExit("usage: run_jumia_native_order_work_hint.py [--before-migration]")
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    with tempfile.TemporaryDirectory(prefix="jumia-work-hint-", dir="/tmp") as socket:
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
                "20261203194000_jumia_native_order_contracted_selection",
            ):
                setup.extend(["-f", MIGRATIONS / f"{name}.sql"])
            if not sys.argv[1:]:
                setup.extend(["-f", MIGRATION])
            if subprocess.run(psql + setup + ["-f", FIXTURE], env=env, timeout=35).returncode:
                raise SystemExit("native order hint SQL fixture failed")
            leftovers = subprocess.check_output(psql + ["-c", """
                SELECT (SELECT count(*) FROM jumia_order_private.native_checkpoint)
                     + (SELECT count(*) FROM jumia_order_private.native_observation_use)
                     + (SELECT count(*) FROM jumia_order_private.work_window)
                     + (SELECT count(*) FROM jumia_order_private.lease)
                     + (SELECT count(*) FROM jumia_order_private.native_order_read_pressure)
                     + (SELECT count(*) FROM jumia_operational_private.observation);"""],
                text=True, env=env, timeout=8)
            if leftovers.strip() != "0":
                raise RuntimeError("work hint replay fixture leaked synthetic rows")
            print("SQL fixture passed and rolled back", flush=True)
            independent_sessions(psql, env)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
