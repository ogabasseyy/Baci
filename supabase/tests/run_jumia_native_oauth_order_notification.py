"""Test real native OAuth notification proof on a disposable PG17 Unix socket."""

import json
import os
from pathlib import Path
import select
import subprocess
import sys
import tempfile
from uuid import UUID

sys.dont_write_bytecode = True
from run_jumia_native_oauth_order_checkpoint import entitlement_definition
from run_jumia_native_oauth_order_selection import MIGRATION as SELECTION, SOURCES, acl_snapshot
from run_jumia_order_cross_window_overlap import HERE, MIGRATIONS, VAT_SCHEMA, VAT_TRIGGERS

MANIFEST = "20261203202000_jumia_native_oauth_order_manifest"
EFFECT = "20261203203000_jumia_native_oauth_order_effect"
NOTIFICATION = "20261203204000_jumia_native_oauth_order_notification"
FIXTURE = HERE / "jumia_native_oauth_order_notification.sql"


def independent_sessions(psql, env):
    def sql(statement):
        return subprocess.check_output(psql, input=statement, text=True, env=env, timeout=15).strip()

    first, second = json.loads(subprocess.check_output(
        psql + ["-v", "oauth_notification_session_setup=1", "-f", FIXTURE], text=True, env=env, timeout=8,
    ))

    def args(record):
        # These two fixed keys come from the disposable SQL fixture, not from
        # external input. UUID parsing also rejects unexpected fixture output.
        order = record["orderId"]
        if order not in {"oauth-effect-ng", "oauth-effect-ke"}:
            raise RuntimeError("disposable notification fixture produced an unexpected order key")
        return f"'{UUID(record['leaseId'])}','{order}','{UUID(record['canonicalId'])}'"

    call = f"jumia_order_private.claim_native_oauth_order_notification({args(first)})"
    delivered = f"jumia_order_private.native_oauth_order_notification_delivered({args(first)})"
    merchant = UUID(sql("SELECT merchant_id FROM jumia_order_private.lease "
                        f"WHERE id='{UUID(first['leaseId'])}';"))

    def expect_merchant_latch():
        result = subprocess.run(psql + ["-v", "VERBOSITY=verbose"], env=env, text=True, capture_output=True, timeout=5,
                                input=f"SELECT FROM public.merchants WHERE id='{merchant}' FOR UPDATE NOWAIT;")
        if result.returncode == 0 or "55P03" not in result.stderr:
            raise RuntimeError("admitted order claim did not retain the common merchant latch")

    quotas = sql("SELECT count(*) FROM jumia_quota_private.slots;")
    counts = """SELECT (SELECT count(*) FROM jumia_order_private.native_oauth_notification_attempt)||':'||
      (SELECT count(*) FROM jumia_order_private.native_oauth_notification_delivery)||':'||
      (SELECT count(*) FROM jumia_order_private.native_checkpoint WHERE completed_cursor IS NOT NULL);"""

    if sql(f"BEGIN READ ONLY; SELECT {call} IS NULL; ROLLBACK;") != "t":
        raise RuntimeError("notification claim released a permit in a read-only transaction")
    if sql(f"BEGIN ISOLATION LEVEL REPEATABLE READ; SELECT {call} IS NULL; ROLLBACK;") != "t":
        raise RuntimeError("notification claim accepted an unsupported isolation level")

    with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env) as holder:
        try:
            # Barrier reports only that a claim was staged; no attempt ID or
            # delivery permit is exposed to the observer or passed to a sender.
            holder.stdin.write(f"BEGIN; SET LOCAL synchronous_commit='on'; SELECT CASE WHEN "
                               f"({call})->>'status'='claimed' THEN 'staged' END;\n")
            holder.stdin.flush()
            if not select.select([holder.stdout], [], [], 5)[0] or holder.stdout.readline().strip() != "staged":
                raise RuntimeError("real independent claim did not stage")
            expect_merchant_latch()
            if sql(f"SELECT {call} IS NULL AND NOT {delivered};") != "t" or sql(counts) != "0:0:0":
                raise RuntimeError("competing session observed provisional delivery or obtained another permit")
            holder.stdin.write("COMMIT;\n")
            holder.stdin.close()
            if holder.wait(timeout=5):
                raise RuntimeError("first independent notification claim did not commit")
        finally:
            if holder.poll() is None:
                holder.kill()

    if sql(f"SELECT {call} IS NULL AND NOT {delivered};") != "t" or sql(counts) != "1:0:0":
        raise RuntimeError("unacknowledged committed claim did not remain pending without an extra permit")
    attempt = UUID(sql("SELECT attempt_id FROM jumia_order_private.native_oauth_notification_attempt;"))
    confirm = f"jumia_order_private.confirm_native_oauth_order_notification({args(first)},'{attempt}')"
    if sql(f"BEGIN; SELECT {confirm}->>'status'; ROLLBACK;") != "delivered" or sql(counts) != "1:0:0":
        raise RuntimeError("provisional confirmation was not rolled back")
    subprocess.run(psql, input=f"BEGIN; SELECT {confirm}; COMMIT;", text=True, env=env, timeout=8,
                   stdout=subprocess.DEVNULL, check=True)
    if json.loads(sql(f"SELECT {call};")) != {"status": "delivered"} or sql(f"SELECT {delivered};") != "t":
        raise RuntimeError("lost confirmation did not recover known exact delivery and only delivery")
    if sql(f"SELECT {confirm} IS NULL;") != "t" or sql(counts) != "1:1:0":
        raise RuntimeError("same confirmation wrote a second receipt or finished the cursor")
    print("ok - independent claim race and discarded committed replies left one exact attempt/delivery", flush=True)

    second_claim = f"jumia_order_private.claim_native_oauth_order_notification({args(second)})"
    second_result = json.loads(sql(f"SELECT {second_claim};"))
    if second_result.get("status") != "claimed":
        raise RuntimeError("distinct country member did not get its own attempt")
    second_attempt = UUID(second_result["attemptId"])
    # Let the actual issued lease expire, without editing any time fences.
    sql(f"SELECT pg_sleep_until(attempt_expires_at) FROM jumia_order_private.native_oauth_notification_attempt "
        f"WHERE attempt_id='{second_attempt}';")
    second_confirm = f"jumia_order_private.confirm_native_oauth_order_notification({args(second)},'{second_attempt}')"
    if sql(f"SELECT {second_claim} IS NULL AND {second_confirm} IS NULL;") != "t" or sql(counts) != "2:1:0":
        raise RuntimeError("expired pending attempt was confirmed, recycled, or used to finish")
    if sql("SELECT count(*) FROM jumia_quota_private.slots;") != quotas:
        raise RuntimeError("native notification altered provider quota")
    print("ok - a genuinely expired pending attempt has no replacement, confirmation, quota or cursor effect", flush=True)

    blocked, unrelated = json.loads(subprocess.check_output(
        psql + ["-v", "oauth_notification_sa_setup=1", "-v", f"native_lease={UUID(second['leaseId'])}",
                "-v", f"native_order={second['orderId']}", "-f", FIXTURE], text=True, env=env, timeout=8,
    ))

    def signed_sa_claim(ref):
        order = ref["orderId"]
        if ref["environment"] != "production" or order not in {second["orderId"], "unrelated-sa-fixture"}:
            raise RuntimeError("disposable SA fixture returned unexpected origin")
        lease, canonical = UUID(ref["leaseId"]), UUID(ref["canonicalId"])
        return f"""
          SET LOCAL SESSION AUTHORIZATION authenticator; SET LOCAL ROLE jumia_order_scheduler;
          SET LOCAL request.method='POST'; SET LOCAL request.headers='{{}}';
          DO $$DECLARE n bigint:=floor(extract(epoch FROM clock_timestamp())); BEGIN
            PERFORM set_config('request.jwt.claims',jsonb_build_object('role','jumia_order_scheduler',
              'aud','jumia-order-storage','operation','notification_claim','environment','production','lease','{lease}',
              'order_id','{order}','canonical_id','{canonical}','iat',n,'exp',n+15)::text,true);
          END $$;
          SELECT public.write_jumia_order_scheduler_notification('{lease}','{order}','{canonical}',NULL);"""

    # The independently validated SA path must not allocate a sender for the
    # expired OAuth attempt even though the mutable local associations differ.
    if sql(f"BEGIN; {signed_sa_claim(blocked)} COMMIT;"):
        raise RuntimeError("the signed SA path released a second claim for an exact retained OAuth order")
    sa_receipts = f"FROM jumia_order_private.notification_receipt WHERE merchant_id='{merchant}';"
    if sql(f"SELECT count(*) {sa_receipts}") != "0":
        raise RuntimeError("denied signed SA claim unexpectedly persisted a receipt")
    with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env, text=True) as holder:
        try:
            holder.stdin.write(f"BEGIN; {signed_sa_claim(unrelated)}\n")
            holder.stdin.flush()
            if not select.select([holder.stdout], [], [], 5)[0]:
                raise RuntimeError("unrelated signed SA claim did not reach the independent barrier")
            if json.loads(holder.stdout.readline()).get("status") != "claimed":
                raise RuntimeError("reverse-mode safety fence disabled a genuinely unrelated SA claim")
            expect_merchant_latch()
            holder.stdin.write("COMMIT;\n")
            holder.stdin.close()
            if holder.wait(timeout=5):
                raise RuntimeError("unrelated signed SA claim did not commit")
        finally:
            if holder.poll() is None:
                holder.kill()
    if sql(f"SELECT order_id {sa_receipts}") != "unrelated-sa-fixture" or sql(counts) != "2:1:0":
        raise RuntimeError("cross-mode claim guard changed the OAuth attempts or unrelated SA origin")
    print("ok - both admitted writers retain the shared latch; normalized cross-mode conflict holds and unrelated SA claims", flush=True)


def main():
    before = sys.argv[1:] == ["--before-migration"]
    sessions_only = sys.argv[1:] == ["--sessions-only"]
    if sys.argv[1:] and not (before or sessions_only):
        raise SystemExit("usage: run_jumia_native_oauth_order_notification.py [--before-migration|--sessions-only]")
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], text=True, env=env, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    with tempfile.TemporaryDirectory(prefix="oauth-notify-", dir="/tmp") as socket:
        data = socket + "/db"
        log = Path(socket) / "postgres.log"
        subprocess.run(["initdb", "-D", data, "-A", "trust", "-U", "postgres", "--no-locale", "-E", "UTF8"],
                       check=True, env=env, timeout=20, stdout=subprocess.DEVNULL)
        ctl = ["pg_ctl", "-D", data, "-w", "-t", "15"]
        try:
            subprocess.run(ctl + ["start", "-l", log, "-o",
                                  f"-k {socket} -c listen_addresses='' -c timezone=UTC -c statement_timeout=14s"],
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
                "-c", """ALTER TABLE public.order_items ALTER COLUMN price TYPE numeric(10,2),
                    ALTER COLUMN line_extension_amount TYPE numeric(12,2);""",
                "-c", "ALTER TABLE public.merchants ADD COLUMN plan_expires_at timestamptz;",
                "-c", entitlement_definition(),
                "-c", VAT_SCHEMA,
                "-c", """ALTER TABLE public.marketplace_integrations ADD COLUMN access_token text,
                    ADD COLUMN refresh_token text, ADD COLUMN token_expires_at timestamptz;
                    ALTER TABLE public.marketplace_integrations DROP CONSTRAINT marketplace_integrations_merchant_id_fkey;
                    ALTER TABLE public.marketplace_integrations ADD FOREIGN KEY (merchant_id)
                      REFERENCES public.merchants(id) ON DELETE CASCADE;
                    CREATE UNIQUE INDEX marketplace_integrations_merchant_platform_shop_marketplace_key
                      ON public.marketplace_integrations(merchant_id,platform,shop_id,marketplace_key);
                    DROP ROLE jumia_quota_reserver;""",
                "-f", MIGRATIONS / "20260626130058_replace_imported_order_items_rpc.sql",
                "-f", MIGRATIONS / "20260930160089_suppress_unchanged_tax_subtotal_rebuilds.sql",
                "-c", VAT_TRIGGERS,
            ]
            for name in SOURCES + (SELECTION, MANIFEST, EFFECT):
                setup.extend(["-f", MIGRATIONS / f"{name}.sql"])
            subprocess.run(psql + setup, check=True, env=env, timeout=35)
            if not before:
                acl = acl_snapshot(psql, env)
                subprocess.run(psql + ["-f", MIGRATIONS / f"{NOTIFICATION}.sql"], check=True, env=env, timeout=8)
                if acl_snapshot(psql, env) != acl:
                    raise RuntimeError("notification migration changed existing public function, lease or role ACLs")
            if sessions_only:
                independent_sessions(psql, env)
                return
            outcome = subprocess.run(psql + ["-f", FIXTURE], env=env, timeout=20)
            if outcome.returncode:
                raise SystemExit(outcome.returncode)
            if subprocess.check_output(psql + ["-c", """
                SELECT (SELECT count(*) FROM jumia_order_private.native_oauth_notification_attempt)
                     + (SELECT count(*) FROM jumia_order_private.native_oauth_notification_delivery)
                     + (SELECT count(*) FROM jumia_order_private.native_oauth_order_effect);"""],
                     text=True, env=env, timeout=8).strip() != "0":
                raise RuntimeError("registered notification test leaked synthetic rows")
            for suffix in ("order_cache_payload_binding", "native_oauth_order_manifest"):
                subprocess.run(psql + ["-f", HERE / f"jumia_{suffix}.sql"], check=True, env=env, timeout=25)
            independent_sessions(psql, env)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
