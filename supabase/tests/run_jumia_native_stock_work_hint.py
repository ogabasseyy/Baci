"""Replay the dormant stock hint against real writes in a disposable PG17 socket."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from uuid import uuid4

sys.dont_write_bytecode = True
from run_jumia_stock_authorized_reconciliation import (
    CATALOG, FIXTURE, GENERATION, HANDOFF, MIGRATION, OAUTH, OBSERVATION,
    RECONCILIATION, SETTLEMENT_MIGRATION, SOURCE, STOCK_MIGRATION,
    TARGET_FENCE_MIGRATION, TRANSACTION_MIGRATION,
)
from run_jumia_stock_target_issuance import ISSUER

HERE = Path(__file__).resolve().parent
ISSUED_WORK = HERE.parent / "migrations/20261203192000_jumia_stock_issued_work.sql"
HINT = HERE.parent / "migrations/20261203201000_jumia_native_stock_work_hint.sql"
HINT_FIXTURE = HERE / "jumia_native_stock_work_hint.sql"


def committed_sessions(sql):
    seed = json.loads(sql("", "-v", "hint_prepare=1", "-f", HINT_FIXTURE))
    params = {"scope": json.dumps(seed["scope"]), "mapping": seed["mappingId"], "batch": seed["batchId"],
              "lease": seed["leaseId"], "proof": seed["proofId"], "authority": seed["authorityId"],
              "wire": seed["wire"], "original": seed["observationId"], "jti": str(uuid4()), "feed": str(uuid4())}

    def call(statement, discard=False, **values):
        args = [arg for key, value in (params | values).items() for arg in ("-v", f"{key}={value}")]
        return sql(statement, *args, discard=discard)

    def hint(**values):
        output = call("BEGIN READ ONLY; SELECT jumia_stock_private.read_native_issued_stock_work_hint("
                      ":'scope'::jsonb,:'mapping'::uuid); COMMIT;", **values)
        return json.loads(output) if output else None

    def snapshot():
        return sql("""SELECT jsonb_build_array(
            (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id) FROM jumia_stock_private.batch b),
            (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM jumia_stock_private.target_lookup t),
            (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.lookup_id) FROM jumia_stock_private.target_issuance i),
            (SELECT jsonb_agg(to_jsonb(d) ORDER BY d.batch_id) FROM jumia_stock_private.dispatch_receipt d),
            (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.batch_id,m.mapping_id) FROM jumia_stock_private.batch_member m),
            (SELECT jsonb_agg(to_jsonb(o) ORDER BY o.id) FROM jumia_operational_private.observation o),
            (SELECT count(*) FROM jumia_stock_private.reconciliation_lease),
            (SELECT count(*) FROM jumia_stock_private.settlement_receipt),
            (SELECT count(*) FROM jumia_quota_private.slots));""")

    expected_new = {"kind": "reuse_new", **{key: seed[key] for key in (
        "batchId", "proofId", "proofExpiresAt", "observationId")}}
    before = snapshot()
    if hint() != expected_new or hint() != expected_new or snapshot() != before:
        raise RuntimeError("committed issuance was not recovered exactly and without mutations")

    # A new process commits the real admission but the acknowledgement is not
    # delivered back to the caller. A separate observer cannot guess a result.
    call("""BEGIN;
        WITH tick AS (SELECT floor(extract(epoch FROM clock_timestamp())) AS n)
        SELECT jumia_stock_private.commit_source_stock_attempt(:'batch'::uuid,:'lease'::uuid,:'proof'::uuid,
          :'authority'::uuid,:'jti'::uuid,n,n+15,:'wire') FROM tick;
        COMMIT;""", discard=True)
    unresolved = call("SELECT attempt_id FROM jumia_stock_private.batch WHERE id=:'batch'::uuid AND state='unknown';")
    unknown = snapshot()
    if not unresolved or hint() is not None or snapshot() != unknown:
        raise RuntimeError("lost admission must remain unknown with no hint or mutation")

    accept = ("SELECT jumia_stock_private.record_acceptance("
              ":'batch'::uuid,:'lease'::uuid,:'attempt'::uuid,:'feed'::uuid);")
    if call(f"BEGIN; {accept} ROLLBACK;", attempt=unresolved) != "t" or hint() is not None or snapshot() != unknown:
        raise RuntimeError("rolled-back acceptance must not become a recovery hint")
    call(f"BEGIN; {accept} COMMIT;", attempt=unresolved, discard=True)
    known = snapshot()
    expected_feed = {"kind": "reconcile", "attemptId": unresolved, "feedId": params["feed"],
                     **{key: seed[key] for key in ("batchId", "mappingId", "sellerSku", "marketplace", "observationId")}}
    if hint() != expected_feed or hint() != expected_feed or snapshot() != known:
        raise RuntimeError("lost acceptance must recover the exact feed without another attempt or lease")
    print("ok - independent sockets recovered a committed issuance and a discarded acceptance; discarded admission held", flush=True)

    # Wait only for this disposable fixture's real deadline. Do not edit seal
    # timestamps or disable immutability to simulate normal 183000 cleanup.
    other = json.loads(sql("", "-v", "hint_prepare=1", "-f", HINT_FIXTURE))
    call("SELECT pg_sleep_until(to_timestamp(max(permit_expires_ms)/1000.0))"
         " FROM jumia_operational_private.observation WHERE id IN (:'original'::uuid,:'other'::uuid);",
         other=other["observationId"])
    if hint(scope=json.dumps(other["scope"]), mapping=other["mappingId"]) is not None:
        raise RuntimeError("expired original new issuance must not be reused")
    if hint() != expected_feed:
        raise RuntimeError("expired original evidence must not suppress exact accepted recovery")
    call("DELETE FROM jumia_operational_private.observation WHERE id=:'original'::uuid;")
    purged = snapshot()
    if hint() != expected_feed or snapshot() != purged:
        raise RuntimeError("purged original observation must not suppress exact accepted recovery")
    print("ok - expired new issuance holds; accepted feed survives expiry and actual original seal cleanup", flush=True)

    reconcile = ("SELECT jumia_stock_private.open_issued_feed_reconciliation("
                 ":'batch'::uuid,:'attempt'::uuid,:'feed'::uuid,:'mapping'::uuid,:'sku',"
                 ":'observation'::uuid,:'scope'::jsonb,NULL);")
    if call(reconcile, attempt=unresolved, sku=seed["sellerSku"], observation=seed["observationId"]):
        raise RuntimeError("hint's retained original identity must never open current reconciliation")
    # This sample is independent and necessarily later than the acceptance.
    current = call("""
        SELECT jumia_operational_private.open_observation(:'scope'::jsonb) AS opened \\gset
        SELECT jumia_operational_private.now_ms() AS seen \\gset
        SELECT jsonb_build_object('leaseId',(:'opened'::jsonb)->'leaseId','scope',:'scope'::jsonb,
          'shopId',(:'scope'::jsonb)->'shopId','orderCountries','["NG"]'::jsonb,
          'stockMarketplace',:'marketplace'::jsonb,'observedAt',:'seen'::bigint,
          'expiresAt',least(((:'opened'::jsonb)->>'expiresAt')::bigint,:'seen'::bigint+9500)) AS evidence \\gset
        SELECT jumia_operational_private.record_observation(:'evidence'::jsonb) AS sealed \\gset
        \\if :sealed
        SELECT (:'evidence'::jsonb)->>'leaseId';
        \\endif
        """, marketplace=json.dumps(seed["marketplace"]))
    if not current:
        raise RuntimeError("independent current observation did not seal")
    lease = call(reconcile, attempt=unresolved, sku=seed["sellerSku"], observation=current)
    if not lease or hint() != {**expected_feed, "expectedPreviousLeaseId": lease}:
        raise RuntimeError("fresh later 192000/185000 lease did not remain bound to the recovered feed")
    print("ok - purged original ID cannot authorize 192000; a newly sealed later observation can", flush=True)


def main():
    if sys.argv[1:] not in ([], ["--before-migration"]):
        raise SystemExit("usage: run_jumia_native_stock_work_hint.py [--before-migration]")
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C"}
    version = subprocess.check_output(["postgres", "--version"], env=env, text=True, timeout=5).strip()
    if not version.startswith("postgres (PostgreSQL) 17."):
        raise SystemExit(f"Need PostgreSQL 17 first on PATH, got {version}")
    print(version, flush=True)
    with tempfile.TemporaryDirectory(prefix="stock-hint-", dir="/tmp") as socket:
        data = socket + "/db"
        subprocess.run(["initdb", "-D", data, "-U", "postgres", "-A", "trust", "--no-locale", "-E", "UTF8"],
                       env=env, check=True, timeout=20, stdout=subprocess.DEVNULL)
        ctl = ["pg_ctl", "-D", data, "-w", "-t", "15"]
        subprocess.run(ctl + ["start", "-l", socket + "/pg.log", "-o",
                              f"-k {socket} -c listen_addresses='' -c timezone=UTC -c statement_timeout=20s"],
                       check=True, env=env, timeout=20)
        try:
            psql = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "postgres", "-d", "postgres"]

            def sql(statement, *args, discard=False):
                return (subprocess.run(psql + list(args), input=statement, env=env, text=True, check=True, timeout=25,
                                       stdout=subprocess.DEVNULL if discard else subprocess.PIPE).stdout or "").strip()

            sql(FIXTURE + CATALOG)
            for migration in (MIGRATION, TRANSACTION_MIGRATION, STOCK_MIGRATION, OAUTH, SETTLEMENT_MIGRATION,
                              TARGET_FENCE_MIGRATION, SOURCE, HANDOFF, OBSERVATION, GENERATION, RECONCILIATION,
                              ISSUER, ISSUED_WORK):
                sql("", "-f", migration)
            if not sys.argv[1:]:
                sql("", "-f", HINT)
            print(sql("", "-f", HINT_FIXTURE), flush=True)
            if sql("SELECT count(*) FROM jumia_stock_private.target_issuance;") != "0":
                raise RuntimeError("registered SQL fixture did not roll back synthetic generations")
            committed_sessions(sql)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env, timeout=20)


if __name__ == "__main__":
    main()
