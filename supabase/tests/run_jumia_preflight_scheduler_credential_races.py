"""Independent transaction witnesses; local socket-only suite, all synthetic."""

import base64
import json
import uuid

from run_jumia_preflight_observation_races import issue


def read_credential(context, target, *, claim=None, epoch=None, duration=15):
    epoch_claim = f",'jumia_credential_read_epoch','{epoch}'" if epoch else ""
    claim_literal = json.dumps(claim).replace("'", "''") if claim else None
    args = f"NULL,'{claim_literal}'" if claim_literal else f"'{target}',NULL"
    return f"""
    SET statement_timeout='4s'; SET request.method='POST';
    SET SESSION AUTHORIZATION authenticator;
    SET ROLE jumia_preflight_credential_reader;
    DO $$ DECLARE n bigint:=floor(extract(epoch FROM clock_timestamp()));
    BEGIN
      PERFORM set_config('request.jwt.claims',jsonb_build_object(
        'role','jumia_preflight_credential_reader','aud','jumia-preflight-credential',
        'jumia_credential_read_context','{context}','jumia_credential_read_environment','production',
        'jumia_credential_read_grant_revision','1','jumia_credential_read_target','{target}',
        'iat',n,'exp',n+{duration},'jti',gen_random_uuid(){epoch_claim})::text,false);
    END $$;
    SELECT public.read_jumia_preflight_scheduler_credential({args});
    """


def credential_races(sql, holder, seed, worker, send, line, claim_call):
    template, merchant, _, integration = seed(sql, "scheduler-credential", with_destination=False)
    grant = sql(f"SELECT jumia_authorization_id FROM marketplace_integrations WHERE id='{integration}'")
    cipher = base64.urlsafe_b64encode(json.dumps({
        "v": 2, "iv": "A" * 16, "tag": "A" * 22, "data": "ZmFrZS1zeW50aGV0aWMtbm90LWEtYmVhcmVy",
    }).encode()).decode().rstrip("=")
    sql(f"""UPDATE jumia_authorizations SET token_expires_at=clock_timestamp()+interval '1 hour',
      client_key_hash=repeat('e',64),credential_ciphertext='{cipher}' WHERE id='{grant}';""")
    begin = issue("begin-enrollment", uuid.uuid4(), integration) + f"""SELECT
      public.begin_jumia_preflight_shops_observation('production','{integration}');"""
    obs = json.loads(sql(begin))["observationId"]
    observation = read_credential("observation", obs)

    def assert_denied_while_held(relation, predicate, read):
        with holder() as proc:
            send(proc, f"""BEGIN; DO $$ BEGIN PERFORM 1 FROM {relation} WHERE {predicate} FOR UPDATE;
              ASSERT FOUND; END $$; SELECT 'held';""")
            assert line(proc) == "held"
            assert not sql(read), f"credential issued while {relation} is held"
            send(proc, "ROLLBACK; SELECT 'released';")
            assert line(proc) == "released"

    assert_denied_while_held("public.jumia_authorizations", f"id='{grant}'", observation)
    assert_denied_while_held("jumia_pf.shops_observation", f"id='{obs}'", observation)
    with holder() as proc:
        send(proc, "BEGIN;" + observation)
        assert json.loads(line(proc))["credentialCiphertext"] == cipher
        assert not sql(observation), "the second session cannot release before the first receipt commits"
        send(proc, "COMMIT; SELECT 'committed';")
        assert line(proc) == "committed"
    assert not sql(observation), "another signed JTI cannot release the same observation after commit"
    epoch = sql(issue("observe-enrollment", obs) + f"SELECT public.record_jumia_preflight_shops_observation('{obs}');")
    assert epoch, "the reader does not consume the proof writer's ticket"

    batch = str(uuid.uuid4())
    sql(f"""
      INSERT INTO jumia_product_export_batches(id,merchant_id,integration_id,jumia_shop_id,business_client_code,
        country_code,selection_id,source_category_id,idempotency_key,request_contract,request_fingerprint,total_items)
        SELECT '{batch}',merchant_id,integration_id,jumia_shop_id,business_client_code,country_code,gen_random_uuid(),
          source_category_id,'{batch}',request_contract,request_fingerprint,total_items
        FROM jumia_product_export_batches WHERE id='{template}';
      INSERT INTO jumia_product_export_batch_items(batch_id,merchant_id,source_product_id,product_id,source_version,
        parent_sku,seller_sku,jumia_category_code,mapping_intent)
        SELECT '{batch}',merchant_id,source_product_id,product_id,source_version,parent_sku,seller_sku,jumia_category_code,
          mapping_intent FROM jumia_product_export_batch_items WHERE batch_id='{template}';
          INSERT INTO private.jumia_verified_batch_handoffs_v1(batch_id,shop_id,confirmation)
            SELECT id,jumia_shop_id,jumia_pf.expected_handoff(id) FROM jumia_product_export_batches WHERE id='{batch}';
    """)
    proof = json.loads(sql(issue("begin-accepted-proof", uuid.uuid4(), batch) + f"""SELECT
      public.begin_jumia_preflight_shops_observation('production','{batch}');"""))["observationId"]
    receipt = sql(issue("observe-accepted-proof", proof) + f"SELECT public.record_jumia_preflight_shops_observation('{proof}');")
    # stamp has a distinct batch claim also required by the existing proof writer.
    stamp = issue("stamp-receipt", receipt, batch).replace(
        "'jumia_proof_target'", f"'jumia_proof_batch','{batch}','jumia_proof_target'"
    )
    assert sql(stamp + f"SELECT public.stamp_jumia_preflight_proof('{receipt}');") == "t"
    claim = json.loads(sql(worker() + claim_call))
    assert claim["batchId"] == batch
    token = claim["claimToken"]
    read = read_credential("claim", token, claim=claim, epoch=epoch)
    for relation, predicate in (
        ("public.marketplace_integrations", f"id='{integration}'"),
        ("public.jumia_product_export_batches", f"id='{batch}'"),
        ("public.jumia_authorizations", f"id='{grant}'"),
        ("jumia_pf.connection_epoch", f"epoch_id='{epoch}'"),
        ("jumia_pf.destination", f"batch_id='{batch}'"),
        ("jumia_pf.proof_receipt", f"id='{receipt}'"),
        ("public.merchants", f"id='{merchant}'"),
        ("public.jumia_product_export_batch_items", f"id='{claim['itemId']}'"),
        ("jumia_pf.reservation", f"item_id='{claim['itemId']}'"),
    ):
        assert_denied_while_held(relation, predicate, read)

    assert not sql("BEGIN ISOLATION LEVEL REPEATABLE READ;" + read + "ROLLBACK;")
    assert not sql("BEGIN READ ONLY;" + read + "ROLLBACK;")

    sql("""
      CREATE SEQUENCE public.credential_read_delay_seen;
      CREATE FUNCTION jumia_pf.test_credential_read_delay() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE deadline timestamptz:=to_timestamp((current_setting('request.jwt.claims')::jsonb->>'exp')::bigint);
      BEGIN
        ASSERT clock_timestamp()<deadline;
        PERFORM nextval('public.credential_read_delay_seen');
        PERFORM pg_sleep_until(deadline+interval '1 millisecond');
        RETURN NEW;
      END $$;
      CREATE TRIGGER test_credential_read_delay BEFORE INSERT ON jumia_pf.scheduler_credential_read
        FOR EACH ROW EXECUTE FUNCTION jumia_pf.test_credential_read_delay();
    """)
    assert not sql(read_credential("claim", token, claim=claim, epoch=epoch, duration=2))
    assert sql("SELECT last_value FROM public.credential_read_delay_seen WHERE is_called") == "1"
    assert sql(f"SELECT count(*) FROM jumia_pf.scheduler_credential_read WHERE target='{token}'") == "0"
    sql("DROP TRIGGER test_credential_read_delay ON jumia_pf.scheduler_credential_read;")
    assert json.loads(sql(read))["credentialCiphertext"] == cipher
    assert not sql(read), "committed claim receipt is one-use too"
    print("Independent sessions: held ticket and claim rows deny, committed replay denies, post-spend JWT expiry rolls back")
