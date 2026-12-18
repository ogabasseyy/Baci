"""Independent synthetic transactions on the socket-only preflight fixture."""

import json
import uuid


def issue(context, jti, target=None):
    target_sql = f"'{target}'::uuid" if target else "NULL::uuid"
    return f"""
    SET SESSION AUTHORIZATION authenticator;
    SET ROLE jumia_preflight_proof_writer;
    DO $$ DECLARE t bigint:=floor(extract(epoch FROM clock_timestamp()));
    BEGIN
      PERFORM set_config('request.jwt.claims',jsonb_build_object(
        'role','jumia_preflight_proof_writer','aud','jumia-preflight-proof',
        'jumia_proof_context','{context}','jumia_proof_environment','production',
        'jumia_proof_target',{target_sql},'iat',t,'exp',t+15,'jti','{jti}')::text,false);
    END $$;
    """


def observation_races(sql, holder, seed, send, line):
    _, merchant, _, integration = seed(sql, "issuance-race", with_destination=False)
    grant = sql(f"SELECT jumia_authorization_id FROM marketplace_integrations WHERE id='{integration}'")
    sql(f"UPDATE jumia_authorizations SET token_expires_at=clock_timestamp()+interval '1 hour' WHERE id='{grant}'")
    begin_enrollment = f"SELECT public.begin_jumia_preflight_shops_observation('production','{integration}');"
    with holder() as stale, holder() as proc:
        send(stale, "BEGIN ISOLATION LEVEL REPEATABLE READ; SELECT 'snapshot' FROM pg_catalog.pg_database LIMIT 1;")
        assert line(stale) == "snapshot"
        send(proc, "BEGIN;" + issue("begin-enrollment", uuid.uuid4(), integration) + begin_enrollment)
        ticket = json.loads(line(proc))
        another = issue("begin-enrollment", uuid.uuid4(), integration) + begin_enrollment
        assert not sql(another), "held integration serializes first issuance without waiting"
        send(proc, "COMMIT; SELECT 'committed';")
        assert line(proc) == "committed"
        send(stale, issue("begin-enrollment", uuid.uuid4(), integration) + f"""SELECT coalesce(
          public.begin_jumia_preflight_shops_observation('production','{integration}')::text,'unavailable');""")
        assert line(stale) == "unavailable", "a stale transaction snapshot cannot open a second observation"
        send(stale, "ROLLBACK; SELECT 'rolled back';")
        assert line(stale) == "rolled back"
    assert not sql(another), "different JTI also cannot reuse the same already-pending target"
    obs = ticket["observationId"]
    record = issue("observe-enrollment", obs) + f"SELECT public.record_jumia_preflight_shops_observation('{obs}');"
    epoch = sql(record)
    assert epoch and not sql(record), "first real enrollment consumes the ticket"

    batch = str(uuid.uuid4())
    with holder() as proc:
        send(proc, f"""BEGIN; UPDATE public.jumia_authorizations
            SET token_expires_at=token_expires_at WHERE id='{grant}'; SELECT 'held';""")
        assert line(proc) == "held"
        # R2 takes the integration lock before inserting a batch. The anchor
        # trigger itself must not wait for this unrelated held grant row.
        assert sql(f"""BEGIN; SET LOCAL lock_timeout='200ms';
          SELECT id FROM marketplace_integrations WHERE id='{integration}' FOR UPDATE;
          INSERT INTO jumia_product_export_batches(id,merchant_id,integration_id,jumia_shop_id,
            business_client_code,country_code,selection_id,source_category_id,idempotency_key,
            request_contract,request_fingerprint,total_items)
          SELECT '{batch}',merchant_id,id,shop_id,marketplace_key,country_code,gen_random_uuid(),
            (SELECT id FROM categories WHERE merchant_id='{merchant}'),'{batch}','{{}}',repeat('a',64),2
          FROM marketplace_integrations WHERE id='{integration}';
          INSERT INTO jumia_product_export_batch_items(batch_id,merchant_id,source_product_id,
            product_id,source_version,parent_sku,seller_sku,jumia_category_code,mapping_intent)
          SELECT '{batch}','{merchant}',id,id,private.jumia_product_export_source_version_v1(merchant_id,id),
            sku,sku,'1900','{{}}' FROM products WHERE merchant_id='{merchant}';
            INSERT INTO private.jumia_verified_batch_handoffs_v1(batch_id,shop_id,confirmation)
              SELECT id,jumia_shop_id,jumia_pf.expected_handoff(id) FROM jumia_product_export_batches WHERE id='{batch}';
          SELECT epoch_id FROM jumia_pf.batch_connection_epoch WHERE batch_id='{batch}'; COMMIT;""").splitlines()[-1] == epoch
        begin_proof = f"SELECT public.begin_jumia_preflight_shops_observation('production','{batch}');"
        assert not sql(issue("begin-accepted-proof", uuid.uuid4(), batch) + begin_proof), "issuer fails closed on held grant"
        send(proc, "COMMIT; SELECT 'committed';")
        assert line(proc) == "committed"
    assert sql(f"SELECT invalidated FROM jumia_pf.connection_epoch WHERE epoch_id='{epoch}'") == "t"
    assert not sql(issue("begin-accepted-proof", uuid.uuid4(), batch) + begin_proof), "captured pre-invalidation epoch is inert"
    # Avoid donating a live enrollment candidate to the older suites.
    sql(f"UPDATE marketplace_integrations SET is_active=false WHERE id='{integration}'")
    print("Independent sessions: competing opens serialized; batch anchor never waits on a held grant and is inert after commit")
