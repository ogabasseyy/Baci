"""Proof-specific concurrency checks, called only by the socket-only fixture."""
from concurrent.futures import ThreadPoolExecutor
import json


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


def proof_expiry_checks(sql, holder, seed, worker, send, line, claim, check):
    if check in ("all", "race"):
        receipt_expiry_during_conflict(sql, holder, seed, worker, send, line, claim)
    if check in ("all", "queue"):
        expired_attempts_do_not_fill_shortlist(sql, seed, worker, claim)
