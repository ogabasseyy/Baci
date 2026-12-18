"""Real independent sessions on a new socket-only cluster; no hosted credentials."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
import argparse
import json
import os
import select
import subprocess
import tempfile
import uuid

from run_jumia_preflight_claim_scope_locks import verify_claim_scope_locks
from run_jumia_preflight_observation_races import observation_races
from run_jumia_preflight_scheduler_credential_races import credential_races
from run_jumia_preflight_proof_expiry import (bounded_worker_order, proof_expiry_checks,
                                             real_receipt_races, rejection_fences, stale_cold_shortlist)

HERE = Path(__file__).resolve().parent
VERSIONS = ("20261022133541", "20261202222529", "20261203020137", "20261203020138",
            "20261203020140", "20261203020141", "20261203033941", "20261203035327",
            "20261203035336", "20261203035345", "20261203035356")
CLAIM = "SELECT public.claim_jumia_export_preflight('production');"

def worker(seconds=15):
    return f"""
    SET SESSION AUTHORIZATION authenticator;
    SET ROLE jumia_preflight_worker;
    DO $$ DECLARE n bigint:=floor(extract(epoch FROM clock_timestamp()));
    BEGIN
      PERFORM set_config('request.jwt.claims',jsonb_build_object(
        'role','jumia_preflight_worker','jumia_preflight_context','server-duplicate-preflight',
        'iat',n,'exp',n+{seconds},'jti',gen_random_uuid())::text,false);
    END $$;
    """

def finish(claim):
    # Only runner-created UUIDs and fixed synthetic fixture strings.
    return worker() + f"""SELECT public.finish_jumia_export_preflight(
        '{json.dumps(claim)}','{{"kind":"absent"}}');"""

def seed(sql, name, with_destination=True):
    merchant, user, grant, integration, category, batch = [str(uuid.uuid4()) for _ in range(6)]
    sql(f"""
      INSERT INTO auth.users(id) VALUES('{user}');
      INSERT INTO merchants(id,user_id,plan_tier) VALUES('{merchant}','{user}','pro');
      INSERT INTO categories(id,merchant_id,name,is_active) VALUES('{category}','{merchant}','Gaming',true);
      INSERT INTO jumia_authorizations(id,merchant_id) VALUES('{grant}','{merchant}');
      INSERT INTO marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
        is_active,connection_method,jumia_authorization_id) VALUES('{integration}','{merchant}','jumia','shop',
          '{name}','NG',true,'self_authorization','{grant}');
      INSERT INTO jumia_product_export_batches(id,merchant_id,integration_id,jumia_shop_id,
        business_client_code,country_code,selection_id,source_category_id,idempotency_key,
        request_contract,request_fingerprint,total_items)
        VALUES('{batch}','{merchant}','{integration}','shop','{name}','NG',gen_random_uuid(),
          '{category}','{batch}','{{}}',repeat('a',64),2);
      INSERT INTO products(id,merchant_id,category_id,sku,has_variants)
        SELECT gen_random_uuid(),'{merchant}','{category}',sku,false
        FROM unnest(ARRAY['shared','prefix-{name}']) sku;
      INSERT INTO jumia_product_export_batch_items(batch_id,merchant_id,source_product_id,
        product_id,source_version,parent_sku,seller_sku,jumia_category_code,mapping_intent)
        SELECT '{batch}','{merchant}',id,id,private.jumia_product_export_source_version_v1(merchant_id,id),
          sku,sku,'1900','{{}}' FROM products WHERE merchant_id='{merchant}';
          INSERT INTO private.jumia_verified_batch_handoffs_v1(batch_id,shop_id,confirmation)
            SELECT id,jumia_shop_id,jumia_pf.expected_handoff(id) FROM jumia_product_export_batches WHERE id='{batch}';
    """)
    if with_destination:
        sql(f"INSERT INTO jumia_pf.destination(batch_id,environment,authorization_id)"
            f" VALUES('{batch}','production','{grant}')")
    return batch, merchant, user, integration

def delayed_conflicts(sql, batch, merchant):
    # Pause on the second ordered INSERT, after eligibility and the unique prefix.
    # Sequence increments survive a rejected subtransaction, proving the pause ran.
    sql("""
      CREATE SEQUENCE reached;
      CREATE FUNCTION delay_conflict() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE expiry timestamptz;
      BEGIN
        IF NEW.sku='shared' THEN
          IF current_setting('test.expire')='jwt' THEN
            expiry:=to_timestamp((current_setting('request.jwt.claims')::jsonb->>'exp')::bigint);
          ELSE
            SELECT plan_expires_at INTO expiry FROM public.merchants WHERE id=NEW.merchant_id;
          END IF;
          ASSERT clock_timestamp()<expiry;
          PERFORM pg_sleep_until(expiry+interval '20 milliseconds');
          ASSERT clock_timestamp()>=expiry;
          PERFORM nextval('public.reached');
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER delay_conflict BEFORE INSERT ON jumia_pf.reservation
        FOR EACH ROW EXECUTE FUNCTION delay_conflict();
    """)
    for count, mode in enumerate(("jwt", "plan"), 1):
        if mode == "plan":
            sql(f"UPDATE merchants SET plan_expires_at=clock_timestamp()+interval '1 second' WHERE id='{merchant}'")
        assert not sql(f"SET test.expire='{mode}';" + worker(2 if mode == "jwt" else 15) + CLAIM)
        assert sql("SELECT last_value FROM reached WHERE is_called") == str(count)
        assert sql(f"SELECT status FROM jumia_product_export_batches WHERE id='{batch}'") == "preflight", mode
        assert sql(f"SELECT count(*) FROM jumia_pf.reservation WHERE batch_id='{batch}'") == "0"
        print(mode, "expired inside unique insertion: no terminal mutation or partial ownership")
    sql(f"DROP TRIGGER delay_conflict ON jumia_pf.reservation; UPDATE merchants SET plan_expires_at=NULL WHERE id='{merchant}'")

def send(proc, statement):
    proc.stdin.write(statement + "\n")
    proc.stdin.flush()

def line(proc):
    if not select.select([proc.stdout], [], [], 6)[0]:
        raise RuntimeError("holder did not respond")
    result = proc.stdout.readline().strip()
    if not result:
        raise RuntimeError("holder returned no witness")
    return result

def release_when_blocked(proc):
    send(proc, """
      DO $$ BEGIN
        FOR i IN 1..1000 LOOP
          IF EXISTS (SELECT FROM pg_stat_activity WHERE application_name='contender'
            AND pg_backend_pid()=ANY(pg_blocking_pids(pid))) THEN RETURN; END IF;
          PERFORM pg_sleep(0.002);
          PERFORM pg_stat_clear_snapshot();
        END LOOP;
        RAISE EXCEPTION 'no independent contender blocked';
      END $$;
      COMMIT;
      SELECT 'released';
    """)
    assert line(proc) == "released"

def test(sql, holder, proof_only=False, proof_check="all"):
    sql((HERE / "jumia_export_preflight_fixture.inc.sql").read_text())
    for version in VERSIONS:
        migration, = (HERE.parent / "migrations").glob(version + "_*.sql")
        sql(migration.read_text())
    sql("ALTER TABLE public.marketplace_integrations ADD access_token text,"
        " ADD refresh_token text, ADD token_expires_at timestamptz;"
        " ALTER TABLE public.jumia_authorizations ADD rotation_version bigint NOT NULL DEFAULT 1;"
        " ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS"
        " TO anon, authenticated, service_role;"
        " ALTER DEFAULT PRIVILEGES IN SCHEMA jumia_pf GRANT ALL ON TABLES"
        " TO anon, authenticated, service_role;")
    for suffix in ("jumia_preflight_connection_proof", "jumia_preflight_first_acquisition_fences",
                   "jumia_preflight_cold_start_recovery", "jumia_preflight_rejected_cold_receipts",
                   "jumia_preflight_observation_issuance", "jumia_preflight_anchored_candidate",
                   "jumia_preflight_claim_scope"):
        migration, = (HERE.parent / "migrations").glob(f"*_{suffix}.sql")
        sql(migration.read_text())
    # Load the real handoff and acquisition fences even for reduced concurrency fixtures.
    sql("CREATE SCHEMA jumia_create_private;")
    for version in ("20261203102000", "20261217150000", "20261217150001", "20261217150002",
                    "20261218070000", "20261218070001", "20261218070002"):
        migration, = (HERE.parent / "migrations").glob(version + "_*.sql")
        sql(migration.read_text())
    # This intentionally reduced schema can represent historical anchor-only
    # families without disabling catalog triggers in a real database.
    sql("""
        BEGIN;
        DO $fixture$
        DECLARE p uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); v uuid:=gen_random_uuid();
        BEGIN
          INSERT INTO products(id,has_variants,inventory_anchor_variant_id) VALUES(p,true,a);
          ASSERT NOT jumia_pf.family_matches(p,NULL),'missing anchor';
          INSERT INTO product_variants(id,product_id,is_inventory_anchor) VALUES(a,p,true);
          ASSERT jumia_pf.family_matches(p,NULL),'singleton anchor permits product SKU';
          ASSERT NOT jumia_pf.family_matches(p,a),'inventory anchor is never sellable';
          INSERT INTO product_variants(id,product_id,is_inventory_anchor) VALUES(v,p,false);
          ASSERT NOT jumia_pf.family_matches(p,NULL),'sellable family cannot use product SKU';
          ASSERT jumia_pf.family_matches(p,v),'actual sellable variant accepted';
          UPDATE products SET inventory_anchor_variant_id=NULL WHERE id=p;
          ASSERT NOT jumia_pf.family_matches(p,v),'orphan anchor blocks even a sellable variant';
        END $fixture$;
        ROLLBACK;
    """)
    if proof_only:
        if proof_check in ("all", "scheduler-credential"):
            sql(test_path=HERE / "jumia_preflight_scheduler_credential.sql")
            print("Scheduler credential: exact pending ticket and live claim, role and replay fences passed")
        if proof_check == "scheduler-credential":
            credential_races(sql, holder, seed, worker, send, line, CLAIM)
        if proof_check in ("all", "intent-e2e"):
            sql(test_path=HERE / "jumia_preflight_intent_e2e.sql")
            print("Authenticated R2 acceptance to R3 proof, scope and worker completion passed")
        if proof_check in ("all", "claim-scope"):
            sql(test_path=HERE / "jumia_preflight_claim_scope.sql")
            print("Claim scope metadata: exact worker snapshot, anchored acquisition and expiry fences passed")
        if proof_check == "claim-scope":
            # Independent sessions need committed seeds; keep them in their own
            # fresh cluster so older empty-receipt and discovery fixtures stay isolated.
            verify_claim_scope_locks(sql, holder, seed, worker, send, line, CLAIM)
        if proof_check in ("all", "anchored"):
            sql(test_path=HERE / "jumia_preflight_anchored_candidate.sql")
            print("Anchored candidate discovery: exact scope, pre-shortlist filtering, and role fences passed")
        if proof_check in ("all", "issuance"):
            sql(test_path=HERE / "jumia_preflight_observation_issuance.sql")
            print("Protected enrollment, prospective batch anchors and receipt issuance passed")
        if proof_check in ("all", "recovery"):
            sql((HERE / "jumia_preflight_cold_start_recovery.sql").read_text())
            print("Cold-start recovery: fresh exact receipt, immutable history, and unchanged worker authority")
        if proof_check == "all":
            print(sql((HERE / "jumia_preflight_connection_proof.sql").read_text()))
            print("Connection proof: role, scope, epoch, freshness, immutability and launch SQL passed")
        if proof_check in ("all", "scope"):
            sql((HERE / "jumia_preflight_proof_source_scope.sql").read_text())
            print("Foreign child excluded from canonical family by candidate, stamp and claim")
        if proof_check in ("all", "recovery-race"):
            real_receipt_races(sql, holder, seed, worker, send, line, CLAIM)
        if proof_check in ("all", "recovery-order"):
            bounded_worker_order(sql, seed, worker, CLAIM)
        if proof_check in ("all", "recovery-stale-shortlist"):
            stale_cold_shortlist(sql, seed, worker, CLAIM)
            rejection_fences(sql, holder, seed, worker, send, line, CLAIM)
        if proof_check in ("all", "race", "queue"):
            proof_expiry_checks(sql, holder, seed, worker, send, line, CLAIM, proof_check)
        if proof_check in ("all", "issuance"):
            observation_races(sql, holder, seed, send, line)
        return
    print(sql((HERE / "jumia_export_preflight.sql").read_text()))
    a, merchant, user, _ = seed(sql, "a")
    first = json.loads(sql(worker() + CLAIM))
    b, other, _, _ = seed(sql, "b")
    delayed_conflicts(sql, b, other)
    # Cancel A to free its namespace. B and C will genuinely race to acquire it.
    def cancel(m, u, batch):
        return f"""SET request.jwt.claim.sub='{u}'; SET ROLE authenticated;
          SELECT status FROM public.cancel_jumia_product_export_batch('{m}','{batch}');"""
    assert sql(cancel(merchant, user, a)) == "cancelled"
    contender = "SET application_name='contender';" + worker() + CLAIM
    with ThreadPoolExecutor(max_workers=1) as pool:
        with holder() as proc:
            send(proc, "BEGIN;" + worker() + CLAIM)
            winner = json.loads(line(proc))
            assert winner["batchId"] == b
            c, _, _, _ = seed(sql, "c")
            loser = pool.submit(sql, contender)
            release_when_blocked(proc)
            assert not loser.result()
        assert sql(f"SELECT status FROM jumia_product_export_batches WHERE id='{c}'") == "preflight_blocked"
        assert sql(f"SELECT count(*) FROM jumia_pf.reservation WHERE batch_id='{b}'") == "2"
        assert sql(f"SELECT count(*) FROM jumia_pf.reservation WHERE batch_id='{c}'") == "0"
        assert sql(finish(first)) == "f"
        print("Independent overlap: complete winner, blocked loser with no prefix; old owner fenced")

        # Hold an actual tenant cancellation open while another tenant waits for
        # the same unique key. The second transaction can acquire only on commit.
        owner = sql(f"SELECT user_id FROM merchants WHERE id='{other}'")
        d, _, _, integration = seed(sql, "d")
        with holder() as proc:
            send(proc, "BEGIN;" + cancel(other, owner, b))
            assert line(proc) == "cancelled"
            pending = pool.submit(sql, contender)
            release_when_blocked(proc)
            replacement = json.loads(pending.result())
        assert replacement["batchId"] == d
        assert sql(finish(winner)) == "f"
        assert sql(f"SELECT count(*) FROM jumia_pf.reservation WHERE batch_id='{d}'") == "2"
        print("Tenant cancellation released only on commit; late finish cannot affect replacement")

        with holder() as proc:
            send(proc, f"BEGIN; UPDATE marketplace_integrations SET is_active=false WHERE id='{integration}'; SELECT 'held';")
            assert line(proc) == "held"
            assert not sql(worker() + CLAIM)
            assert sql(finish(replacement)) == "f"
            send(proc, "COMMIT; SELECT 'done';")
            assert line(proc) == "done"
        sql(f"UPDATE marketplace_integrations SET is_active=true WHERE id='{integration}'")
        assert sql(finish(replacement)) == "f"
        assert sql("SELECT count(*) FROM jumia_pf.reservation") == "0"
        assert sql(f"SELECT status FROM jumia_product_export_batches WHERE id='{d}'") == "cancelled"
        print("Concurrent deactivation fenced claim/finish; reconnect cannot revive cancelled work")

        # Unlike D above, this candidate has no outstanding lease. Prove it was
        # otherwise claimable by rolling the deactivation back and retrying.
        e, _, _, integration = seed(sql, "e")
        with holder() as proc:
            send(proc, f"BEGIN; UPDATE marketplace_integrations SET is_active=false WHERE id='{integration}'; SELECT 'held';")
            assert line(proc) == "held"
            assert not sql(worker() + CLAIM)
            send(proc, "ROLLBACK; SELECT 'done';")
            assert line(proc) == "done"
        assert json.loads(sql(worker() + CLAIM))["batchId"] == e
        print("Otherwise due first claim skips held deactivation, succeeds only after rollback")

def main():
    if not __debug__:
        raise RuntimeError("Assertions required")
    args = argparse.ArgumentParser()
    args.add_argument("--proof-only", action="store_true")
    args.add_argument("--proof-check", default="all",
                      choices=("all", "scope", "race", "queue", "recovery", "recovery-race", "recovery-order",
                               "recovery-stale-shortlist", "issuance", "anchored", "claim-scope", "intent-e2e",
                               "scheduler-credential"))
    options = args.parse_args()
    env = {k: v for k, v in os.environ.items() if not k.startswith("PG")}
    with tempfile.TemporaryDirectory(prefix="jumia-pf-", dir="/tmp") as socket:
        data = socket + "/db"
        subprocess.run(["initdb", "-D", data, "-U", "postgres", "-A", "trust",
                        "--no-locale", "-E", "UTF8"], check=True, env=env, stdout=subprocess.DEVNULL)
        ctl = ["pg_ctl", "-D", data, "-w"]
        subprocess.run(ctl + ["start", "-l", socket + "/postgres.log",
                             "-o", f"-k {socket} -c listen_addresses=''"], check=True, env=env)
        cmd = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "postgres", "-d", "postgres"]

        def sql(statement=None, *, test_path=None):
            command = cmd + ["-f", str(test_path)] if test_path else cmd
            return subprocess.check_output(command, input=statement, text=True, env=env, timeout=15).strip()

        @contextmanager
        def holder():
            with subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env) as proc:
                try:
                    yield proc
                finally:
                    proc.stdin.close()

        try:
            test(sql, holder, options.proof_only, options.proof_check)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env)


if __name__ == "__main__":
    main()
