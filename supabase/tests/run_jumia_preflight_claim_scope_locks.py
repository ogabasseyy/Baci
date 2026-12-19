"""Independent claim-scope lock witnesses, only on the socket-only fixture."""

import json
import uuid


def verify_claim_scope_locks(sql, holder, seed, worker, send, line, claim_call):
    template, merchant, _, integration = seed(sql, "claim-scope-lock", with_destination=False)
    grant = sql(f"SELECT jumia_authorization_id FROM marketplace_integrations WHERE id='{integration}'")
    batch, epoch, receipt = (str(uuid.uuid4()) for _ in range(3))
    sql(f"""
      UPDATE jumia_authorizations SET token_expires_at=clock_timestamp()+interval '1 hour' WHERE id='{grant}';
      INSERT INTO jumia_pf.connection_epoch(epoch_id,integration_id,authorization_id,merchant_id,environment,
        shop_id,business_client_code,country_code,established_at)
        VALUES('{epoch}','{integration}','{grant}','{merchant}','production','shop','claim-scope-lock','NG',
          clock_timestamp()-interval '1 minute');
      INSERT INTO jumia_product_export_batches(id,merchant_id,integration_id,jumia_shop_id,business_client_code,
        country_code,selection_id,source_category_id,idempotency_key,request_contract,request_fingerprint,total_items)
        SELECT '{batch}',merchant_id,integration_id,jumia_shop_id,business_client_code,country_code,gen_random_uuid(),
          source_category_id,'{batch}',request_contract,request_fingerprint,total_items
        FROM jumia_product_export_batches WHERE id='{template}';
      INSERT INTO jumia_product_export_batch_items(batch_id,merchant_id,source_product_id,product_id,source_version,
        parent_sku,seller_sku,jumia_category_code,mapping_intent)
        SELECT '{batch}',merchant_id,source_product_id,product_id,source_version,parent_sku,seller_sku,
          jumia_category_code,mapping_intent FROM jumia_product_export_batch_items WHERE batch_id='{template}';
          INSERT INTO private.jumia_verified_batch_handoffs_v1(batch_id,shop_id,confirmation)
            SELECT id,jumia_shop_id,jumia_pf.expected_handoff(id) FROM jumia_product_export_batches WHERE id='{batch}';
      WITH tick AS (SELECT clock_timestamp() n)
      INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
        SELECT '{receipt}',jumia_pf.proof_scope('{batch}','production'),n,n+interval '25 seconds' FROM tick;
      INSERT INTO jumia_pf.destination(batch_id,environment,authorization_id,proof_receipt_id,proof_expires_at)
        SELECT '{batch}','production','{grant}',id,expires_at FROM jumia_pf.proof_receipt WHERE id='{receipt}';
    """)
    claim = json.loads(sql(worker() + claim_call))
    assert claim["batchId"] == batch
    item, token = claim["itemId"], claim["claimToken"]
    claim_literal = json.dumps(claim).replace("'", "''")
    resolve = f"""
      SET statement_timeout='1s';
      SET SESSION AUTHORIZATION authenticator;
      SET ROLE jumia_preflight_worker;
      DO $$ DECLARE n bigint:=floor(extract(epoch FROM clock_timestamp()));
      BEGIN
        PERFORM set_config('request.jwt.claims',jsonb_build_object(
          'role','jumia_preflight_worker','aud','authenticated','jumia_preflight_context','resolve-claim-scope',
          'jumia_preflight_environment','production','jumia_preflight_claim_token','{token}',
          'iat',n,'exp',n+15,'jti',gen_random_uuid())::text,false);
      END $$;
      SELECT public.resolve_jumia_preflight_claim_scope('{claim_literal}');
    """
    expected = json.loads(sql(resolve))
    assert expected["epochId"] == epoch
    for relation, predicate, is_scope in (
        ("public.marketplace_integrations", f"id='{integration}'", True),
        ("public.jumia_product_export_batches", f"id='{batch}'", True),
        ("public.jumia_authorizations", f"id='{grant}'", True),
        ("jumia_pf.connection_epoch", f"epoch_id='{epoch}'", True),
        ("jumia_pf.destination", f"batch_id='{batch}'", True),
        ("jumia_pf.proof_receipt", f"id='{receipt}'", True),
        ("public.merchants", f"id='{merchant}'", True),
        ("public.jumia_product_export_batch_items", f"id='{item}'", True),
        ("jumia_pf.reservation", f"item_id='{item}'", True),
        ("public.products", f"merchant_id='{merchant}'", False),
        ("public.jumia_product_export_batch_items", f"batch_id='{batch}' AND id<>'{item}'", False),
    ):
        with holder() as proc:
            send(proc, f"""BEGIN; DO $$ BEGIN PERFORM 1 FROM {relation} WHERE {predicate} FOR UPDATE;
                ASSERT FOUND; END $$; SELECT 'held';""")
            assert line(proc) == "held"
            result = sql(resolve)
            if is_scope:
                assert not result, f"held scope {relation} was not refused"
            else:
                assert json.loads(result) == expected, f"resolver unnecessarily locked {relation}"
            send(proc, "ROLLBACK; SELECT 'released';")
            assert line(proc) == "released"
    assert json.loads(sql(resolve)) == expected
    sql(f"DELETE FROM jumia_pf.reservation WHERE batch_id='{batch}';"
        f"UPDATE marketplace_integrations SET is_active=false WHERE id='{integration}';")
    print("Independent sessions: held claim-scope rows deny; held live products and sibling items do not block metadata")
