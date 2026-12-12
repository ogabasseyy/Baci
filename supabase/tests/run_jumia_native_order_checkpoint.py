"""Replay the native checkpoint contract with no inherited env and no TCP."""

import json
import os
from pathlib import Path
import select
import subprocess
import sys
import tempfile
from uuid import uuid4

sys.dont_write_bytecode = True
from run_jumia_order_cross_window_overlap import HERE, MIGRATIONS, VAT_SCHEMA, VAT_TRIGGERS


MIGRATION = MIGRATIONS / "20261203189000_jumia_native_order_checkpoint.sql"


def finish_transactions(psql, env):
    def sql(statement, expected=None):
        result = subprocess.check_output(psql, input=statement, env=env, text=True, timeout=8).strip()
        if expected is not None and result != expected:
            raise RuntimeError(f"expected {expected!r}, got {result!r}")
        return result

    merchant, integration, grant, shop = (str(uuid4()) for _ in range(4))
    scope = {"merchantId": merchant, "integrationId": integration, "shopId": shop, "authorizationId": grant,
             "environment": "staging", "countryCode": "NG", "marketplaceKey": "market-ng",
             "connectionType": "self_authorization", "grantRevision": "1"}
    clean_scope = {k: v for k, v in scope.items() if k not in ("grantRevision", "connectionType")}
    sql(f"""
        INSERT INTO public.merchants(id,plan_tier) VALUES('{merchant}','pro');
        INSERT INTO public.jumia_authorizations(id,merchant_id,token_expires_at,rotation_version)
          VALUES('{grant}','{merchant}',clock_timestamp()+interval '1 hour',1);
        INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
          is_active,connection_method,jumia_authorization_id,last_sync_at,sync_error)
          VALUES('{integration}','{merchant}','jumia','{shop}','market-ng','NG',true,'self_authorization','{grant}',NULL,'unchanged');
    """)

    def observe(consequence, ttl=8000):
        return sql(f"""
            WITH permit AS MATERIALIZED (
              SELECT jumia_operational_private.open_observation('{json.dumps(scope)}'::jsonb) AS proof
            ), sealed AS MATERIALIZED (
              SELECT id, jumia_operational_private.record_observation(jsonb_build_object(
                'leaseId',id,'scope','{json.dumps(scope)}'::jsonb,'shopId','{shop}','orderCountries','["NG"]'::jsonb,
                'stockMarketplace',NULL,'observedAt',n,'expiresAt',least((proof->>'expiresAt')::bigint,n+{ttl}))) AS ok
              FROM permit CROSS JOIN LATERAL (SELECT (proof->>'leaseId')::uuid AS id) x
                CROSS JOIN (SELECT jumia_operational_private.now_ms() AS n) t
            ) SELECT {consequence} FROM sealed WHERE ok;
        """)

    enrollment = observe("jumia_order_private.enroll_native_order_checkpoint("
                         f"'{json.dumps(scope)}'::jsonb,id,date_trunc('second',statement_timestamp())-interval '1 hour')")
    if enrollment != "t":
        raise RuntimeError("commit fixture did not enroll")
    lease = observe(f"jumia_order_private.open_native_order_window('{integration}',id,"
                    "date_trunc('second',statement_timestamp())-interval '5 minutes')", ttl=4000)
    if not lease:
        raise RuntimeError("commit fixture did not issue")
    sql(f"""SELECT jumia_order_private.attest_work_window(jsonb_build_object('leaseId',l.id,'credentialVersion','1',
      'priorCursor',l.prior_cursor,'updatedAfter',to_char(w.lower_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'updatedBefore',to_char(l.upper_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),'scope','{json.dumps(clean_scope)}'::jsonb,
      'members','[]'::jsonb))->>'status'
      FROM jumia_order_private.lease l JOIN jumia_order_private.work_window w ON w.id=l.work_window_id WHERE l.id='{lease}';""", "ready")
    finish = f"""SELECT jumia_order_private.finish_work_window(l.id,l.upper_cursor)
                 FROM jumia_order_private.lease l WHERE l.id='{lease}';"""
    no_progress = f"""SELECT completed_cursor IS NULL AND completed_lease_id IS NULL
                       FROM jumia_order_private.native_checkpoint WHERE integration_id='{integration}';"""
    with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env) as held:
        try:
            held.stdin.write("BEGIN;\n" + finish + "\n")
            held.stdin.flush()
            if not select.select([held.stdout], [], [], 5)[0] or held.stdout.readline().strip() != "t":
                raise RuntimeError("contending fixture did not finish inside its transaction")
            sql(no_progress, "t")
            sql(finish, "f")
            held.communicate("ROLLBACK;\n", timeout=5)
            if held.returncode:
                raise RuntimeError("held transaction did not roll back")
        finally:
            if held.poll() is None:
                held.kill()
                held.wait(timeout=5)
    sql(no_progress, "t")
    # Drop the committed finish response. A second session must obtain the
    # exact acknowledgement without changing either terminal physical row.
    subprocess.run(psql, input=finish, text=True, env=env, check=True,
                   timeout=8, stdout=subprocess.DEVNULL)
    versions = f"""SELECT concat(c.completed_cursor,':',c.xmin,':',c.ctid,':',w.xmin,':',w.ctid,':',l.xmin,':',l.ctid)
      FROM jumia_order_private.native_checkpoint c JOIN jumia_order_private.lease l ON l.id=c.completed_lease_id
      JOIN jumia_order_private.work_window w ON w.id=l.work_window_id
      WHERE c.integration_id='{integration}' AND c.completed_lease_id='{lease}' AND c.completed_cursor=l.upper_cursor
        AND l.state='finished' AND w.finished_at IS NOT NULL;"""
    before = sql(versions)
    if not before:
        raise RuntimeError("committed completion is missing its exact receipt")
    sql(f"SELECT pg_sleep_until(expires_at) FROM jumia_order_private.lease WHERE id='{lease}';")
    sql(finish, "t")
    sql(versions, before)
    sql(f"""SELECT last_sync_at IS NULL AND sync_error='unchanged'
             FROM public.marketplace_integrations WHERE id='{integration}';""", "t")
    print("Separate sessions: competing finish held, rollback did not advance, lost commit ACK replay read only")


def main():
    if sys.argv[1:] not in ([], ["--before-migration"]):
        raise SystemExit("usage: run_jumia_native_order_checkpoint.py [--before-migration]")
    # Only an executable search path and a fixed locale; no connection defaults or secrets.
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    with tempfile.TemporaryDirectory(prefix="jumia-native-", dir="/tmp") as socket:
        data = socket + "/db"
        subprocess.run(["initdb", "-D", data, "-A", "trust", "-U", "postgres", "--no-locale", "-E", "UTF8"],
                       check=True, env=env, timeout=20, stdout=subprocess.DEVNULL)
        ctl = ["pg_ctl", "-D", data, "-w", "-t", "15"]
        log = Path(socket) / "postgres.log"
        try:
            subprocess.run(ctl + ["start", "-l", log,
                                  "-o", f"-k {socket} -c listen_addresses='' -c timezone=UTC -c statement_timeout=12s"],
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
            ]
            if not sys.argv[1:]:
                args.extend(["-f", MIGRATION])
            subprocess.run(psql + args + ["-f", HERE / "jumia_native_order_checkpoint.sql"],
                           check=True, env=env, timeout=35)
            leftovers = subprocess.check_output(psql + ["-c", """
                SELECT (SELECT count(*) FROM jumia_order_private.native_checkpoint)
                     + (SELECT count(*) FROM jumia_order_private.native_observation_use)
                     + (SELECT count(*) FROM jumia_order_private.lease)
                     + (SELECT count(*) FROM jumia_operational_private.observation);"""],
                text=True, env=env, timeout=10)
            if leftovers.strip() != "0":
                raise RuntimeError("Native transactional contract leaked fixture rows")
            finish_transactions(psql, env)
            subprocess.run(psql + [
                "-f", HERE / "jumia_order_scheduler_storage.sql",
                "-f", HERE / "jumia_operational_shop_observation.sql",
                "-f", HERE / "jumia_order_durable_window.sql",
                "-f", HERE / "jumia_order_cross_window_overlap.sql",
            ], check=True, env=env, timeout=35)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
