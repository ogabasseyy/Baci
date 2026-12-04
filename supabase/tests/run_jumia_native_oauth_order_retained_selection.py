"""Check retained selection with committed, independent disposable PG17 sessions."""

from contextlib import contextmanager
import hashlib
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
from run_jumia_native_oauth_order_manifest import MIGRATION as MANIFEST
from run_jumia_native_oauth_order_selection import MIGRATION as SELECTION, SOURCES, acl_snapshot
from run_jumia_order_cross_window_overlap import HERE, MIGRATIONS, VAT_SCHEMA, VAT_TRIGGERS

MIGRATION = "20261203206000_jumia_native_oauth_order_retained_selection"
FIXTURE = HERE / "jumia_native_oauth_order_retained_selection.sql"
UPPER = "2004-01-01T12:40:00Z"
LOCK = "jumia_order_private.read_retained_native_oauth_order_selection"
BEGIN = "BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE; SET LOCAL synchronous_commit='on';"


def literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def read(scope):
    return f"{LOCK}({literal(json.dumps(scope))}::jsonb)"


def open_selection(seed):
    integration = UUID(seed["scope"]["integrationId"])
    proof = UUID(seed["proof"])
    return f"jumia_order_private.open_native_oauth_order_selection('{integration}','{proof}','{UPPER}')"


@contextmanager
def independent_transaction(psql, env, query):
    with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env, text=True) as child:
        def send(statement):
            child.stdin.write(statement + "\n")
            child.stdin.flush()

        def receive():
            if not select.select([child.stdout], [], [], 5)[0]:
                raise RuntimeError("separate session did not reach its barrier")
            value = child.stdout.readline().strip()
            if not value:
                raise RuntimeError("separate session returned no barrier value")
            return value

        try:
            send(BEGIN)
            send(query)
            yield receive(), send, receive
            child.stdin.close()
            if child.wait(timeout=5):
                raise RuntimeError("separate transaction failed")
        finally:
            if child.poll() is None:
                child.kill()


def replay(psql, env):
    args = [
        "-f", HERE / "jumia_order_scheduler_storage_fixture.inc.sql",
        "-f", HERE / "jumia_order_durable_window_fixture.inc.sql",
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
    for name in SOURCES + (SELECTION, MANIFEST):
        args.extend(["-f", MIGRATIONS / (name + ".sql")])
    subprocess.run(psql + args, check=True, env=env, timeout=35)


def scoped_versions(integration, proof):
    return f"""SELECT jsonb_build_array(
      (SELECT jsonb_agg(jsonb_build_array(x.xmin::text,x.ctid::text,to_jsonb(x)) ORDER BY x.id)
       FROM jumia_order_private.work_window x WHERE x.integration_id='{integration}'),
      (SELECT jsonb_agg(jsonb_build_array(x.xmin::text,x.ctid::text,to_jsonb(x)) ORDER BY x.id)
       FROM jumia_order_private.lease x WHERE x.integration_id='{integration}'),
      (SELECT jsonb_build_array(x.xmin::text,x.ctid::text,to_jsonb(x)) FROM jumia_order_private.native_observation_use x
       WHERE x.observation_id='{proof}'),
      (SELECT jsonb_build_array(x.xmin::text,x.ctid::text,to_jsonb(x)) FROM jumia_operational_private.observation x
       WHERE x.id='{proof}'),
      (SELECT jsonb_build_array(x.xmin::text,x.ctid::text,to_jsonb(x)) FROM jumia_order_private.native_checkpoint x
       WHERE x.integration_id='{integration}'),
      (SELECT jsonb_build_array(x.xmin::text,x.ctid::text,x.last_sync_at,x.sync_config)
       FROM public.marketplace_integrations x WHERE x.id='{integration}'),
      (SELECT count(*) FROM jumia_order_private.work_import),
      (SELECT count(*) FROM jumia_order_private.notification_receipt),
      (SELECT count(*) FROM public.orders),
      (SELECT count(*) FROM public.jumia_orders));"""


def helpers(psql, env):
    def sql(query):
        return subprocess.check_output(psql, input=query, env=env, text=True, timeout=8).strip()

    def seed(ttl=10000):
        return json.loads(subprocess.check_output(
            psql + ["-v", f"oauth_retained_test_ttl={ttl}", "-f", FIXTURE],
            env=env, text=True, timeout=8,
        ))

    def held(scope):
        return sql(f"{BEGIN}\nSELECT {read(scope)} IS NULL;\nCOMMIT;") == "t"

    return sql, seed, held


def check_commit(psql, env):
    sql, seed, held = helpers(psql, env)
    for finish in ("ROLLBACK", "COMMIT"):
        source = seed()
        scope = source["scope"]
        integration = UUID(scope["integrationId"])
        proof = UUID(source["proof"])
        versions = scoped_versions(integration, proof)
        before = sql(versions)
        call = read(scope)
        # Return only the hash at the issuer's barrier; no descriptor leaves
        # the issuing session. The independent read must recreate its bytes.
        barrier = f"SELECT encode(sha256(convert_to(({open_selection(source)})::text,'UTF8')),'hex');"
        with independent_transaction(psql, env, barrier) as (digest, send, receive):
            if len(digest) != 64 or not held(scope) or sql(versions) != before:
                raise RuntimeError("in-flight issuance became visible to a second session")
            send(f"SELECT {call} IS NULL;")
            if receive() != "t":
                raise RuntimeError("issuing transaction saw its own provisional receipt")
            send(finish + ";")
        if finish == "ROLLBACK":
            if not held(scope) or sql(versions) != before:
                raise RuntimeError("rollback created retained work")
            continue

        committed = sql(versions)
        query = f"{BEGIN}\nSHOW fsync;\nSELECT {call};\nCOMMIT;"
        fsync, receipt_text = sql(query).splitlines()
        if fsync != "on" or hashlib.sha256(receipt_text.encode()).hexdigest() != digest:
            raise RuntimeError("committed recovery did not reproduce the original descriptor")
        receipt = json.loads(receipt_text)
        window = UUID(receipt["windowId"])
        row = receipt["row"]
        if UUID(receipt["leaseId"]) != window or row["sync_config"] != {"orders": True, "stock": False} \
                or receipt["oauthAuthority"]["orderCountries"] != ["KE", "NG"]:
            raise RuntimeError("the recovery descriptor had the wrong scope, generation or projection")
        if not held(source["saScope"]) or sql(query).splitlines() != [fsync, receipt_text] or sql(versions) != committed:
            raise RuntimeError("recovery wrote rows, changed versions or emitted a different frame")
        peer = seed()["scope"]
        invalid = [
            None, [], "oauth", {**scope, "extra": "x" * 2048}, {**scope, "extra": True},
            {key: value for key, value in scope.items() if key != "familyId"},
            {**scope, "familyId": peer["familyId"]}, {**scope, "merchantId": peer["merchantId"]},
            {**scope, "shopId": peer["shopId"]}, {**scope, "environment": "staging"},
            {**scope, "connectionType": "self_authorization"}, {**scope, "grantRevision": 1},
            {**scope, "grantRevision": "01"}, {**scope, "grantRevision": "9223372036854775808"},
            {**scope, "integrationId": scope["integrationId"].upper()},
            {**scope, "integrationId": "00000000-0000-0000-0000-000000000000"},
        ]
        for changed in invalid:
            if not held(changed):
                raise RuntimeError("crossed or noncanonical scope recovered a descriptor")
        with independent_transaction(psql, env,
                f"SELECT 'locked' FROM jumia_order_private.work_window WHERE id='{window}' FOR UPDATE;") as (mark, send, _):
            if mark != "locked" or not held(scope):
                raise RuntimeError("a busy lease generation did not hold")
            send("ROLLBACK;")
        if sql(query).splitlines() != [fsync, receipt_text] or sql(versions) != committed:
            raise RuntimeError("busy or crossed reads modified the recoverable generation")
    print("Independent PG17 sessions: in-flight/same-transaction/rollback hold; lost reply recovers byte-identically",
          flush=True)


def check_holds(psql, env):
    sql, seed, held = helpers(psql, env)
    for case in ("whole-second", "lease-no-op", "superseded", "terminal", "detached",
                 "source", "expired", "rotated", "fractional"):
        source = seed(1200 if case == "expired" else 10000)
        scope = source["scope"]
        original = json.loads(sql(f"{BEGIN}\nSELECT {open_selection(source)};\nCOMMIT;"))
        lease = UUID(original["leaseId"])
        integration = UUID(scope["integrationId"])
        family = UUID(scope["familyId"])
        shop = UUID(scope["shopId"])
        merchant = UUID(scope["merchantId"])
        versions = scoped_versions(integration, UUID(source["proof"]))
        mutations = {
            "whole-second": f"UPDATE jumia_order_private.lease SET upper_cursor=upper_cursor+interval '1 second' WHERE id='{lease}';",
            "lease-no-op": f"UPDATE jumia_order_private.lease SET upper_cursor=upper_cursor WHERE id='{lease}';",
            "superseded": f"""DO $fixture$ DECLARE successor uuid:=gen_random_uuid(); BEGIN
                UPDATE jumia_order_private.work_window SET superseded_by=successor WHERE id='{lease}';
                INSERT INTO jumia_order_private.work_window(id,integration_id,active_lease_id,lower_cursor,finished_at)
                  VALUES(successor,'{integration}',successor,'2004-01-01T12:34:56Z',clock_timestamp());
                END $fixture$;""",
            "terminal": f"UPDATE jumia_order_private.work_window SET finished_at=clock_timestamp() WHERE id='{lease}';",
            "detached": f"UPDATE jumia_order_private.work_window SET active_lease_id=gen_random_uuid() WHERE id='{lease}';",
            # Last, emulate historical corruption in the disposable schema
            # despite the normal storage check on whole-second upper bounds.
            "fractional": f"""ALTER TABLE jumia_order_private.lease DROP CONSTRAINT lease_upper_cursor_check;
                UPDATE jumia_order_private.lease SET upper_cursor=upper_cursor+interval '1 microsecond' WHERE id='{lease}';""",
            "source": f"UPDATE public.marketplace_integrations SET last_sync_at=last_sync_at WHERE id='{integration}';",
            "expired": "SELECT pg_sleep_for(interval '1300 milliseconds');",
            "rotated": f"""DO $fixture$ DECLARE claim record;
                binding bytea:=sha256('synthetic retained binding'::bytea);
                envelope bytea:=sha256('synthetic retained rotated envelope'::bytea);
                BEGIN
                  SELECT * INTO STRICT claim FROM jumia_oauth_private.claim_refresh(
                    '{family}','{merchant}','production',binding,'{integration}','{shop}',1,clock_timestamp()+interval '15 seconds');
                  ASSERT claim.claim_id IS NOT NULL;
                  INSERT INTO jumia_oauth_private.verified_refresh(claim_id,sealed_sha256,verified_at,token_expires_at)
                    VALUES(claim.claim_id,sha256(envelope),clock_timestamp(),clock_timestamp()+interval '1 hour');
                  ASSERT jumia_oauth_private.confirm_refresh(
                    '{family}','{merchant}','production',binding,'{integration}','{shop}',1,claim.claim_id,envelope)=2;
                END $fixture$;""",
        }
        sql(mutations[case])
        if case in ("whole-second", "lease-no-op") and sql(
            f"SELECT (jumia_order_private.lock_native_oauth_order_lease('{lease}')).id='{lease}';"
        ) != "t":
            raise RuntimeError("rewrite fixture must remain accepted by the current-scope validator")
        after = sql(versions)
        extra_hold = case != "rotated" or held({**scope, "grantRevision": "2"})
        if not held(scope) or not extra_hold or sql(versions) != after:
            raise RuntimeError(f"{case} generation did not remain held and unchanged")
    print("Current-proof denials: rewritten, superseded, terminal, detached, fractional, source drift, expired and rotated",
          flush=True)


def main():
    before = sys.argv[1:] == ["--before-migration"]
    if sys.argv[1:] and not before:
        raise SystemExit("usage: run_jumia_native_oauth_order_retained_selection.py [--before-migration]")
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    with tempfile.TemporaryDirectory(prefix="jumia-oauth-retained-", dir="/tmp") as socket:
        data = socket + "/db"
        log = Path(socket) / "postgres.log"
        subprocess.run(["initdb", "-D", data, "-A", "trust", "-U", "postgres", "--no-locale", "-E", "UTF8"],
                       check=True, env=env, timeout=20, stdout=subprocess.DEVNULL)
        ctl = ["pg_ctl", "-D", data, "-w", "-t", "15"]
        try:
            subprocess.run(ctl + ["start", "-l", log, "-o",
                                  f"-k {socket} -c listen_addresses='' -c statement_timeout=12s"],
                           check=True, env=env, timeout=20)
        except subprocess.CalledProcessError:
            if log.exists():
                print(log.read_text(), file=sys.stderr)
            raise
        try:
            psql = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "postgres", "-d", "postgres"]
            replay(psql, env)
            if not before:
                rights = acl_snapshot(psql, env)
                subprocess.run(psql + ["-f", MIGRATIONS / (MIGRATION + ".sql")], check=True, env=env, timeout=8)
                if acl_snapshot(psql, env) != rights:
                    raise RuntimeError("recovery altered a pre-existing ACL")
            result = subprocess.run(psql + ["-f", FIXTURE], env=env, timeout=30)
            if result.returncode:
                raise SystemExit(result.returncode)
            sql, _, _ = helpers(psql, env)
            if sql("SELECT count(*) FROM jumia_order_private.lease;") != "0":
                raise RuntimeError("transactional fixture leaked lease rows")
            for test in ("jumia_native_oauth_order_selection.sql", "jumia_native_oauth_order_manifest.sql"):
                subprocess.run(psql + ["-f", HERE / test], check=True, env=env, timeout=35)
            check_commit(psql, env)
            check_holds(psql, env)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
