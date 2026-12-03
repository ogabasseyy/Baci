"""Proof-specific concurrency checks, called only by the socket-only fixture."""
from concurrent.futures import ThreadPoolExecutor
import json
import uuid


def install_receipt(sql, batch, expiry):
    # Only internal test-generated UUIDs/deadline expressions. Bypass provider
    # issuance for the consumer race (the SQL proof suite tests issuance).
    return sql(f"""
      WITH deadline AS MATERIALIZED (SELECT {expiry} AS t),
      receipt AS (
        INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
          SELECT gen_random_uuid(),jsonb_build_object('batchId',b.id),deadline.t-interval '5 seconds',deadline.t
          FROM public.jumia_product_export_batches b CROSS JOIN deadline WHERE b.id='{batch}'
          RETURNING id,expires_at)
      INSERT INTO jumia_pf.destination(batch_id,environment,authorization_id,proof_receipt_id,proof_expires_at)
        SELECT b.id,'production',m.jumia_authorization_id,r.id,r.expires_at
        FROM public.jumia_product_export_batches b JOIN public.marketplace_integrations m ON m.id=b.integration_id
        CROSS JOIN receipt r WHERE b.id='{batch}'
        RETURNING extract(epoch FROM proof_expires_at);
    """)


def receipt_expiry_during_conflict(sql, holder, seed, worker, send, line, claim):
    winner, merchant, user, _ = seed(sql, "expiry-winner", with_destination=False)
    install_receipt(sql, winner, "clock_timestamp()+interval '1 second'")
    # Start the contender inside the lock timeout, then witness it really
    # waiting on the live winner. Release only once the receipt is expired.
    with ThreadPoolExecutor(max_workers=1) as pool, holder() as proc:
        send(proc, "BEGIN;" + worker() + claim)
        first = json.loads(line(proc))
        # Establish the winner before exposing the other ready batch.
        assert first["batchId"] == winner
        loser, _, _, _ = seed(sql, "expiry-loser", with_destination=False)
        deadline = install_receipt(sql, loser, "clock_timestamp()+interval '2 seconds'")
        pending = pool.submit(sql, f"""
          SET application_name='proof-expiry-contender';
          DO $$ BEGIN PERFORM pg_sleep_until(to_timestamp({deadline})-interval '85 milliseconds'); END $$;
        """ + worker() + claim)
        send(proc, f"""
          RESET SESSION AUTHORIZATION;
          DO $$ BEGIN
            LOOP
              PERFORM pg_stat_clear_snapshot();
              EXIT WHEN EXISTS (SELECT FROM pg_stat_activity WHERE application_name='proof-expiry-contender'
                AND wait_event='transactionid' AND pg_backend_pid()=ANY(pg_blocking_pids(pid)));
              ASSERT clock_timestamp()<to_timestamp({deadline}), 'contender never blocked before receipt expiry';
              PERFORM pg_sleep(0.002);
            END LOOP;
            ASSERT clock_timestamp()<to_timestamp({deadline}), 'receipt expired before observed unique wait';
            PERFORM pg_sleep_until(to_timestamp({deadline})+interval '5 milliseconds');
            PERFORM pg_stat_clear_snapshot();
            ASSERT EXISTS (SELECT FROM pg_stat_activity WHERE application_name='proof-expiry-contender'
              AND wait_event='transactionid' AND pg_backend_pid()=ANY(pg_blocking_pids(pid))),
              'contender left before release; the unique wait did not reach post-expiry conflict';
          END $$;
          COMMIT;
          SELECT 'released';
        """)
        assert line(proc) == "released"
        assert not pending.result()
    assert sql(f"SELECT status FROM public.jumia_product_export_batches WHERE id='{loser}'") == "preflight", (
        "a contender whose receipt expired while waiting must not become preflight_blocked"
    )
    assert sql(f"SELECT count(*) FROM jumia_pf.reservation WHERE batch_id='{loser}'") == "0"
    assert sql(f"SELECT NOT acquired FROM jumia_pf.destination WHERE batch_id='{loser}'") == "t"
    assert sql(f"SELECT acquired AND proof_expires_at<=clock_timestamp() FROM jumia_pf.destination"
               f" WHERE batch_id='{winner}'") == "t"
    assert sql(worker() + f"""SELECT public.finish_jumia_export_preflight(
      '{json.dumps(first)}','{{"kind":"continue","nextCursor":"expiry-page-2"}}');""") == "t"
    assert json.loads(sql(worker() + claim))["batchId"] == winner
    assert sql(f"""SET request.jwt.claim.sub='{user}'; SET ROLE authenticated;
      SELECT status FROM public.cancel_jumia_product_export_batch('{merchant}','{winner}');""") == "cancelled"
    print("Independent unique conflict: receipt expired while blocked; no terminal status or partial reservation")
    print("Acquired traversal can finish and claim another page after its original receipt expiry")


def expired_attempts_do_not_fill_shortlist(sql, seed, worker, claim):
    for i in range(16):
        expired, _, _, _ = seed(sql, f"shortlist-expired-{i}", with_destination=False)
        install_receipt(sql, expired, "clock_timestamp()-interval '1 second'")
    target, _, _, _ = seed(sql, "shortlist-target", with_destination=False)
    install_receipt(sql, target, "clock_timestamp()+interval '10 seconds'")
    # Repeated seeded orderings in rolled-back transactions. An expired row
    # must not occupy any of the eight attempts in any ordering.
    for ordering in (-0.9, -0.6, -0.3, 0.0, 0.3, 0.6, 0.9):
        result = sql(f"BEGIN; DO $$ BEGIN PERFORM setseed({ordering}); END $$;" + worker() + claim + "ROLLBACK;")
        assert result and json.loads(result)["batchId"] == target, "expired contender starved the bounded shortlist"
    print("Expired unacquired destinations are absent from the bounded candidate shortlist")


def bounded_worker_order(sql, seed, worker, claim):
    continuing, merchant, user, _ = seed(sql, "continuing-order", with_destination=False)
    install_receipt(sql, continuing, "clock_timestamp()+interval '20 seconds'")
    first_page = json.loads(sql(worker() + claim))
    assert first_page["batchId"] == continuing
    assert sql(worker() + f"""SELECT public.finish_jumia_export_preflight(
      '{json.dumps(first_page)}','{{"kind":"continue","nextCursor":"older-due-page"}}');""") == "t"
    sibling = json.loads(sql(worker() + claim))
    assert sibling["batchId"] == continuing and sibling["itemId"] != first_page["itemId"]
    assert sql(worker() + f"""SELECT public.finish_jumia_export_preflight(
      '{json.dumps(sibling)}','{{"kind":"absent"}}');""") == "t"

    earliest, _, _, _ = seed(sql, "cold-order-earliest", with_destination=False)
    batches = [earliest]
    install_receipt(sql, earliest, "clock_timestamp()+interval '20 seconds'")
    for i in range(9):
        later, _, _, _ = seed(sql, f"cold-order-later-{i}", with_destination=False)
        batches.append(later)
        install_receipt(sql, later, "clock_timestamp()+interval '28 seconds'")
    next_page = json.loads(sql(worker() + claim))
    assert next_page["batchId"] == continuing and next_page["checkpoint"]["expectedCursor"] == "older-due-page"
    assert sql(f"""SET request.jwt.claim.sub='{user}'; SET ROLE authenticated;
      SELECT status FROM public.cancel_jumia_product_export_batch('{merchant}','{continuing}');""") == "cancelled"
    # Distinct seeds change the old random-all shortlist. The nearest first
    # acquisition deadline is protected even when all eight slots could fill.
    for ordering in (-0.8, -0.2, 0.3, 0.9):
        result = sql(f"BEGIN; DO $$ BEGIN PERFORM setseed({ordering}); END $$;" + worker() + claim + "ROLLBACK;")
        assert result and json.loads(result)["batchId"] == earliest, "eligible cold claim depended on random selection"
    batch_ids = ",".join(f"'{batch}'" for batch in batches)
    sql(f"UPDATE public.jumia_product_export_batches SET status='preflight_blocked' WHERE id IN ({batch_ids})")
    print("A due continuation still runs, then the earliest eligible cold claim wins deterministically with a full queue")


def proof_writer(context, batch, receipt):
    return f"""
      SET SESSION AUTHORIZATION authenticator;
      SET ROLE jumia_preflight_proof_writer;
      DO $$ DECLARE n bigint:=floor(extract(epoch FROM clock_timestamp()));
      BEGIN
        PERFORM set_config('request.jwt.claims',jsonb_build_object('role','jumia_preflight_proof_writer',
          'aud','jumia-preflight-proof','jumia_proof_context','{context}','jumia_proof_environment','production',
          'jumia_proof_batch','{batch}','jti','{receipt}','iat',n,'exp',n+15)::text,false);
      END $$;
    """


def enroll_batch(sql, seed, name):
    batch, merchant, user, integration = seed(sql, name, with_destination=False)
    sql(f"""
      INSERT INTO jumia_pf.connection_epoch(epoch_id,integration_id,authorization_id,merchant_id,
        environment,shop_id,business_client_code,country_code,established_at)
      SELECT gen_random_uuid(),m.id,m.jumia_authorization_id,m.merchant_id,'production',
        m.shop_id,m.marketplace_key,'NG',clock_timestamp()-interval '1 minute'
      FROM public.marketplace_integrations m WHERE id='{integration}';
    """)
    return batch, merchant, user


def insert_receipt(sql, scope, seconds, observed="clock_timestamp()"):
    ident = uuid.uuid4()
    deadline = sql(f"""
      WITH observed AS MATERIALIZED (SELECT {observed} AS t)
      INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
        SELECT '{ident}','{scope}',t,t+interval '{seconds} seconds' FROM observed
      RETURNING extract(epoch FROM expires_at);
    """)
    return ident, deadline


def stamp(batch, receipt):
    return proof_writer("stamp-receipt", batch, receipt) + f"SELECT public.stamp_jumia_preflight_proof('{receipt}');"


def issuer_scope(sql, batch):
    # Synthetic issuer setup only: use the protected evidence for the chosen
    # fixture batch. Production proof discovery and worker claim stay untargeted.
    return sql(f"SELECT jumia_pf.proof_scope('{batch}','production')")


def cancel(sql, batch, merchant, user):
    assert sql(f"""SET request.jwt.claim.sub='{user}'; SET ROLE authenticated;
      SELECT status FROM public.cancel_jumia_product_export_batch('{merchant}','{batch}');""") == "cancelled"


def stale_cold_shortlist(sql, seed, worker, claim):
    older = [enroll_batch(sql, seed, f"cold-source-drift-{i}") for i in range(8)]
    healthy, merchant, user = enroll_batch(sql, seed, "cold-healthy-ninth")
    scope = issuer_scope(sql, healthy)
    old, expiry = insert_receipt(sql, scope, 1)
    assert sql(stamp(healthy, old)) == "t"
    sql(f"SELECT pg_sleep_until(to_timestamp({expiry})+interval '1 millisecond')")
    observed = sql("SELECT extract(epoch FROM clock_timestamp())")
    recovered, deadline = insert_receipt(sql, scope, 6, f"to_timestamp({observed})")
    assert sql(stamp(healthy, recovered)) == "t"
    for batch, old_merchant, _ in older:
        stale, same_deadline = insert_receipt(sql, issuer_scope(sql, batch), 6, f"to_timestamp({observed})")
        assert deadline == same_deadline
        assert sql(stamp(batch, stale)) == "t"
        sql(f"UPDATE public.products SET sku='drift-'||sku WHERE merchant_id='{old_merchant}'")

    assert not sql(worker() + claim), "only eight candidates may be validated by the first call"
    next_claim = sql(worker() + claim)
    assert next_claim and json.loads(next_claim)["batchId"] == healthy, (
        "eight already rejected cold proofs must not starve the healthy recovered ninth"
    )
    assert sql(f"SELECT acquired AND proof_receipt_id='{recovered}' FROM jumia_pf.destination"
               f" WHERE batch_id='{healthy}'") == "t"
    batch_ids = ",".join(f"'{batch}'" for batch, _, _ in older)
    assert sql(f"SELECT count(*) FROM public.jumia_product_export_batches b"
               f" JOIN jumia_pf.destination d ON d.batch_id=b.id WHERE b.id IN ({batch_ids})"
               " AND b.status='preflight' AND NOT d.acquired AND NOT d.invalidated") == "8"
    assert sql(f"SELECT count(*) FROM jumia_pf.reservation WHERE batch_id IN ({batch_ids})") == "0"
    cancel(sql, healthy, merchant, user)

    restored, restored_merchant, restored_user = older[0]
    sql(f"UPDATE public.products SET sku=substr(sku,7) WHERE merchant_id='{restored_merchant}'")
    assert not sql(worker() + claim), "restoring source does not revive the old rejected receipt"
    sql(f"SELECT pg_sleep_until(to_timestamp({deadline})+interval '1 millisecond')")
    candidate = sql(proof_writer("read-candidate", restored, uuid.uuid4()) +
                    "SELECT public.read_jumia_preflight_proof_candidate('production');")
    assert candidate and json.loads(candidate)["batchId"] == restored
    fresh, _ = insert_receipt(sql, candidate, 20)
    assert sql(stamp(restored, fresh)) == "t", "fresh proof may recover the restored exact same scope"
    assert json.loads(sql(worker() + claim))["batchId"] == restored
    cancel(sql, restored, restored_merchant, restored_user)
    print("Eight stale cold receipts did not starve the healthy ninth; restored source required fresh evidence")


def rejection_fences(sql, holder, seed, worker, send, line, claim):
    batch, merchant, user = enroll_batch(sql, seed, "cold-transient-fences")
    receipt, _ = insert_receipt(sql, issuer_scope(sql, batch), 20)
    assert sql(stamp(batch, receipt)) == "t"
    with holder() as proc:
        send(proc, f"""BEGIN; SELECT 'held' WHERE EXISTS (SELECT FROM public.products
          WHERE merchant_id='{merchant}' FOR UPDATE);""")
        assert line(proc) == "held"
        assert not sql(worker() + claim), "source lock contention should defer the first claim"
        send(proc, "ROLLBACK; SELECT 'released';")
        assert line(proc) == "released"
    sql(f"UPDATE public.merchants SET plan_expires_at=clock_timestamp()-interval '1 second' WHERE id='{merchant}'")
    assert not sql(worker() + claim), "plan denial must not allow acquisition"
    sql(f"UPDATE public.merchants SET plan_expires_at=NULL WHERE id='{merchant}'")
    assert json.loads(sql(worker() + claim))["batchId"] == batch, "transient lock/plan denial must not retire a receipt"
    cancel(sql, batch, merchant, user)

    sql("""
      CREATE SEQUENCE cold_rejection_delay_seen;
      CREATE FUNCTION delay_cold_rejection() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE expiry timestamptz;
      BEGIN
        expiry:=to_timestamp((current_setting('request.jwt.claims')::jsonb->>'exp')::bigint);
        ASSERT clock_timestamp()<expiry;
        PERFORM nextval('public.cold_rejection_delay_seen');
        PERFORM pg_sleep_until(expiry+interval '1 millisecond');
        RETURN NEW;
      END $$;
      CREATE TRIGGER test_delay_cold_rejection BEFORE UPDATE OF rejected_cold_receipt_id ON jumia_pf.destination
        FOR EACH ROW EXECUTE FUNCTION delay_cold_rejection();
    """)
    batch, merchant, user = enroll_batch(sql, seed, "cold-late-rejection")
    receipt, _ = insert_receipt(sql, issuer_scope(sql, batch), 20)
    assert sql(stamp(batch, receipt)) == "t"
    sql(f"UPDATE public.products SET sku='drift-'||sku WHERE merchant_id='{merchant}'")
    assert not sql(worker(2) + claim)
    assert sql("SELECT is_called FROM public.cold_rejection_delay_seen") == "t", "rejection really attempted a write"
    assert sql(f"SELECT rejected_cold_receipt_id IS NULL FROM jumia_pf.destination WHERE batch_id='{batch}'") == "t", (
        "a stale JWT must roll back even the non-terminal receipt exclusion"
    )
    sql(f"DROP TRIGGER test_delay_cold_rejection ON jumia_pf.destination;"
        f" UPDATE public.products SET sku=substr(sku,7) WHERE merchant_id='{merchant}'")
    assert json.loads(sql(worker() + claim))["batchId"] == batch
    cancel(sql, batch, merchant, user)
    print("Transient lock/plan denials did not retire proof; a late JWT expiry rolled back the attempted exclusion")


def real_receipt_races(sql, holder, seed, worker, send, line, claim):
    def enrolled_batch(name):
        batch, merchant, user = enroll_batch(sql, seed, name)
        scope = sql(proof_writer("read-candidate", batch, uuid.uuid4()) +
                    "SELECT public.read_jumia_preflight_proof_candidate('production');")
        assert json.loads(scope)["batchId"] == batch
        return batch, merchant, user, scope

    batch, merchant, user, scope = enrolled_batch("cold-claim-winner")
    old, expiry = insert_receipt(sql, scope, 2)
    assert sql(stamp(batch, old)) == "t"
    with holder() as proc:
        send(proc, "BEGIN;" + worker() + claim)
        assert json.loads(line(proc))["batchId"] == batch
        sql(f"SELECT pg_sleep_until(to_timestamp({expiry})+interval '1 millisecond')")
        recovery, _ = insert_receipt(sql, scope, 20)
        assert sql(stamp(batch, recovery)) == "f", "replacement cannot race ahead of the held first claim"
        send(proc, "COMMIT; SELECT 'committed';")
        assert line(proc) == "committed"
    assert sql(stamp(batch, recovery)) == "f", "an acquired winner remains ineligible after receipt expiry"
    assert sql(f"SELECT acquired AND proof_receipt_id='{old}' FROM jumia_pf.destination WHERE batch_id='{batch}'") == "t"
    assert sql(f"SELECT count(*) FROM jumia_pf.reservation WHERE batch_id='{batch}'") == "2"
    cancel(sql, batch, merchant, user)

    batch, merchant, user, scope = enrolled_batch("cold-proof-winner")
    old, expiry = insert_receipt(sql, scope, 1)
    assert sql(stamp(batch, old)) == "t"
    sql(f"SELECT pg_sleep_until(to_timestamp({expiry})+interval '1 millisecond')")
    first, _ = insert_receipt(sql, scope, 20)
    second, _ = insert_receipt(sql, scope, 20)
    with holder() as proc:
        send(proc, "BEGIN;" + stamp(batch, first))
        assert line(proc) == "t", "a missed first handoff should accept a fresh same-scope receipt"
        assert sql(stamp(batch, second)) == "f", "second stamp cannot overwrite a concurrent replacement"
        assert not sql(worker() + claim), "uncommitted receipt cannot admit the worker"
        send(proc, "COMMIT; SELECT 'committed';")
        assert line(proc) == "committed"
    assert sql(stamp(batch, second)) == "f", "second stamp cannot extend the fresh winner"
    assert sql(stamp(batch, first)) == "t", "lost acknowledgement of a current replacement is idempotent"
    assert json.loads(sql(worker() + claim))["batchId"] == batch
    assert sql(f"SELECT acquired AND proof_receipt_id='{first}' FROM jumia_pf.destination WHERE batch_id='{batch}'") == "t"
    cancel(sql, batch, merchant, user)
    print("Independent sessions: an acquired winner stays fenced and concurrent recovery has one immutable winner")


def proof_expiry_checks(sql, holder, seed, worker, send, line, claim, check):
    if check in ("all", "race"):
        receipt_expiry_during_conflict(sql, holder, seed, worker, send, line, claim)
    if check in ("all", "queue"):
        expired_attempts_do_not_fill_shortlist(sql, seed, worker, claim)
