-- Dormant owner-only navigation to an existing issued stock generation.
BEGIN;

CREATE FUNCTION jumia_stock_private.read_native_issued_stock_work_hint(p_scope jsonb,p_mapping uuid)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY INVOKER
SET search_path='' SET timezone='UTC' AS $$
  -- One snapshot and clock sample. The scoped 187000 index is the discovery
  -- boundary; refuse multiple unsettled candidates before filtering scope.
  WITH sampled AS MATERIALIZED (
    SELECT clock_timestamp() AS at
  ), requested AS MATERIALIZED (
    SELECT CASE WHEN jsonb_typeof(p_scope->'grantRevision')='string'
      AND p_scope->>'grantRevision' COLLATE "C" ~ '^[1-9][0-9]{0,18}$'
      AND (length(p_scope->>'grantRevision')<19 OR p_scope->>'grantRevision' COLLATE "C"<='9223372036854775807')
      THEN (p_scope->>'grantRevision')::bigint END AS revision
  ), retained AS MATERIALIZED (
    SELECT i.mapping_id,i.seller_sku,b.id,b.state,b.proof_id,b.proof_until,b.attempt_id,b.feed_id,b.credential_revision,
      t.scope,t.observation_id,identity.market,previous.lease_id AS previous_lease_id,
      proof.source_matches,
      proof.acceptance_matches AND m.outcome IS NULL AND settlement.batch_id IS NULL
        AND (previous.lease_id IS NULL OR (proof.reconciliation_matches AND times.previous_revision<=wanted.revision))
        AS reconcile,
      seal.id IS NOT NULL AND times.original_expires_ms>floor(extract(epoch FROM s.at)*1000)
        AND s.at<b.proof_until AND b.attempt_id IS NULL AND b.quota_jti IS NULL AND b.attempted_at IS NULL
        AND b.feed_id IS NULL AND b.accepted_at IS NULL AND d.batch_id IS NULL AND m.batch_id IS NULL
        AND NOT EXISTS (SELECT FROM jumia_stock_private.reconciliation_lease r WHERE r.batch_id=b.id) AS reuse
    FROM jumia_stock_private.target_issuance i
    JOIN jumia_stock_private.batch b ON b.id=i.batch_id
    -- Missing or inconsistent evidence remains in the candidate set. It
    -- must neither produce a hint nor allow a competing generation to win.
    LEFT JOIN jumia_stock_private.target_lookup t ON t.id=i.lookup_id
    LEFT JOIN jumia_stock_private.source_approval a ON a.batch_id=b.id
    LEFT JOIN jumia_stock_private.source_frame f ON f.batch_id=b.id
    LEFT JOIN jumia_operational_private.observation seal ON seal.id=t.observation_id
    LEFT JOIN jumia_stock_private.dispatch_receipt d ON d.batch_id=b.id
    LEFT JOIN jumia_stock_private.batch_member m ON m.batch_id=b.id AND m.mapping_id=i.mapping_id
    LEFT JOIN jumia_stock_private.reconciliation_lease previous ON previous.batch_id=b.id AND previous.is_current
    LEFT JOIN jumia_stock_private.reconciliation_scope prior ON prior.lease_id=previous.lease_id
    LEFT JOIN jumia_operational_private.observation later_seal ON later_seal.id=prior.observation_id
    LEFT JOIN jumia_stock_private.settlement_receipt settlement ON settlement.batch_id=b.id
    CROSS JOIN sampled s
    CROSS JOIN requested wanted
    CROSS JOIN LATERAL (SELECT
      CASE WHEN b.connection_type='oauth' THEN a.oauth_family_id ELSE a.authorization_id END AS authority_id,
      jsonb_build_object('countryCode',a.country_code,'marketplaceKey',b.marketplace_key) AS market,
      jsonb_build_array(jsonb_build_object('mappingId',i.mapping_id,'sellerSku',i.seller_sku,
        'id',i.product_sid,'stock',t.source->'stock')) AS frame) identity
    CROSS JOIN LATERAL (SELECT
      CASE WHEN jsonb_typeof(seal.evidence->'observedAt')='number' AND seal.evidence->>'observedAt' ~ '^[0-9]{1,15}$'
        THEN (seal.evidence->>'observedAt')::bigint END AS original_seen_ms,
      CASE WHEN jsonb_typeof(seal.evidence->'expiresAt')='number' AND seal.evidence->>'expiresAt' ~ '^[0-9]{1,15}$'
        THEN (seal.evidence->>'expiresAt')::bigint END AS original_expires_ms,
      CASE WHEN jsonb_typeof(later_seal.evidence->'observedAt')='number'
        AND later_seal.evidence->>'observedAt' ~ '^[0-9]{1,15}$'
        THEN (later_seal.evidence->>'observedAt')::bigint END AS later_seen_ms,
      CASE WHEN jsonb_typeof(prior.scope->'grantRevision')='string'
        AND prior.scope->>'grantRevision' COLLATE "C" ~ '^[1-9][0-9]{0,18}$'
        AND (length(prior.scope->>'grantRevision')<19 OR prior.scope->>'grantRevision' COLLATE "C"<='9223372036854775807')
        THEN (prior.scope->>'grantRevision')::bigint END AS previous_revision
    ) times
    CROSS JOIN LATERAL (SELECT
      (t.scope=jsonb_build_object('merchantId',b.merchant_id,'integrationId',b.integration_id,'shopId',b.shop_id,
        'environment',b.environment,'connectionType',b.connection_type,'grantRevision',b.credential_revision::text)
        || CASE WHEN b.connection_type='oauth' THEN jsonb_build_object('familyId',identity.authority_id)
          ELSE identity.market||jsonb_build_object('authorizationId',identity.authority_id) END
      AND NOT EXISTS (SELECT FROM unnest(ARRAY[b.merchant_id,b.integration_id,b.shop_id,identity.authority_id,
          t.observation_id,i.product_sid]) ids(id) WHERE id IS NULL
          OR id IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff'))
      AND jumia_operational_private.market_key_valid(b.marketplace_key)
      AND a.country_code IN ('CI','DZ','EG','GH','KE','MA','NG','SN','TN','UG','ZA') AND t.marketplace=identity.market
      AND ROW(i.environment,i.shop_id,t.merchant_id,t.mapping_id,t.id)
        IS NOT DISTINCT FROM ROW(b.environment,b.shop_id,b.merchant_id,p_mapping,b.proof_id)
      AND ROW(a.lease_id,a.proof_id,a.environment,a.merchant_id,a.integration_id,a.shop_id,a.marketplace_key,
        a.connection_type,a.credential_revision,a.expires_at) IS NOT DISTINCT FROM
        ROW(b.lease_id,b.proof_id,b.environment,b.merchant_id,b.integration_id,b.shop_id,b.marketplace_key,
          b.connection_type,b.credential_revision,b.proof_until)
      AND b.lease_until=b.proof_until+interval '30 seconds'
      AND a.observed_at>=to_timestamp(t.opened_ms/1000.0)
      AND a.observed_at=date_trunc('milliseconds',a.observed_at) AND b.proof_until=date_trunc('milliseconds',b.proof_until)
      AND f.prepared_at>=a.observed_at AND f.prepared_at<b.proof_until AND f.prepared_at<=s.at
      AND b.proof_until<=to_timestamp(t.expires_ms/1000.0)
      AND jsonb_typeof(t.source->'localProductId')='string' AND t.source ? 'localVariantId'
      AND jsonb_typeof(t.source->'referenceId')='string'
      AND (t.source->>'sellerSku') COLLATE "C"=i.seller_sku AND t.source->'sellerSku'=to_jsonb(i.seller_sku)
      AND jsonb_typeof(t.source->'stock')='number' AND t.source->>'stock' ~ '^(0|[1-9][0-9]{0,9})$'
      AND (length(t.source->>'stock')<10 OR t.source->>'stock' COLLATE "C"<='2147483647')
      AND a.targets=jsonb_build_array(jsonb_build_object('mappingId',i.mapping_id,'sellerSku',i.seller_sku,
        'localProductId',t.source->'localProductId','localVariantId',t.source->'localVariantId',
        'referenceId',t.source->'referenceId','outboundSid',i.product_sid))
      AND f.wire_products::text COLLATE "C"=identity.frame::text
      AND b.payload_sha256=sha256(convert_to(f.wire_products::text,'UTF8'))
      AND (seal.id IS NULL OR (
        -- When present, the original is the exact stored seal used for
        -- issuance. Accepted history can survive normal 183000 cleanup.
        seal.merchant_id=b.merchant_id AND seal.scope=t.scope AND seal.evidence=jsonb_build_object(
          'leaseId',t.observation_id,'scope',t.scope,'shopId',b.shop_id,'orderCountries',jsonb_build_array(a.country_code),
          'stockMarketplace',identity.market,'observedAt',times.original_seen_ms,'expiresAt',times.original_expires_ms)
        AND seal.opened_ms>0 AND times.original_seen_ms BETWEEN seal.opened_ms AND t.opened_ms
        AND t.expires_ms<=times.original_expires_ms
        AND times.original_expires_ms<=least(seal.permit_expires_ms,times.original_seen_ms+10000)
      ))
      AND NOT EXISTS (SELECT FROM jumia_stock_private.batch_member other
        WHERE other.batch_id=b.id AND other.mapping_id<>i.mapping_id)) AS source_matches,

      (b.state='accepted' AND b.attempt_id IS NOT NULL AND b.quota_jti IS NOT NULL
      AND b.attempted_at>=f.prepared_at AND b.attempted_at<b.proof_until
      AND b.accepted_at>=b.attempted_at AND b.accepted_at<b.lease_until AND b.accepted_at<=s.at
      AND b.feed_id NOT IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')
      AND d.attempt_id=b.attempt_id AND d.authority_id=identity.authority_id AND d.dispatch_generation>0
      AND d.wire_sha256=sha256(convert_to('{"products":[{"sellerSku":'||to_json(i.seller_sku)::text||
        ',"id":'||to_json(i.product_sid::text)::text||',"stock":'||(t.source->>'stock')||'}]}','UTF8'))
      AND m.seller_sku=i.seller_sku AND m.product_id=i.product_sid AND to_jsonb(m.stock)=t.source->'stock') AS acceptance_matches,

      (prior.lease_id IS NOT NULL AND previous.lease_id<>b.lease_id AND prior.observation_id<>t.observation_id
      AND prior.observation_id NOT IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')
      AND prior.scope-'grantRevision'=t.scope-'grantRevision' AND times.previous_revision>=b.credential_revision
      AND previous.expires_at=to_timestamp(prior.expires_ms/1000.0) AND previous.expires_at>b.accepted_at
      AND (later_seal.id IS NULL OR (
        -- A retained current or historical renewal must match its own seal.
        -- If 183000 purged it, immutable 185000 scope/expiry still links it
        -- to the settled attempt; we do not recreate or revalidate it.
        later_seal.merchant_id=b.merchant_id AND later_seal.scope=prior.scope
        AND later_seal.evidence=jsonb_build_object(
          'leaseId',prior.observation_id,'scope',prior.scope,'shopId',b.shop_id,'orderCountries',jsonb_build_array(a.country_code),
          'stockMarketplace',identity.market,'observedAt',times.later_seen_ms,'expiresAt',prior.expires_ms)
        AND later_seal.opened_ms>0 AND times.later_seen_ms>=later_seal.opened_ms
        AND times.later_seen_ms>floor(extract(epoch FROM b.accepted_at)*1000)
        AND prior.expires_ms>times.later_seen_ms
        AND prior.expires_ms<=least(later_seal.permit_expires_ms,times.later_seen_ms+10000)
        AND (settlement.batch_id IS NULL OR settlement.settled_at>=to_timestamp(times.later_seen_ms/1000.0))
      ))) AS reconciliation_matches
    ) proof
    WHERE i.environment=(p_scope->>'environment') COLLATE "C" AND i.mapping_id=p_mapping
      AND jsonb_typeof(p_scope)='object' AND octet_length(p_scope::text)<=2048
      AND p_mapping NOT IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')
      AND NOT (b.state='new' AND b.proof_until=TIMESTAMPTZ '0001-01-01 00:00:00+00'
        AND d.batch_id IS NULL AND m.batch_id IS NULL AND settlement.batch_id IS NULL
        AND NOT EXISTS (SELECT FROM jumia_stock_private.batch_member other WHERE other.batch_id=b.id)
        AND NOT EXISTS (SELECT FROM jumia_stock_private.reconciliation_lease r WHERE r.batch_id=b.id))
      AND NOT ((proof.source_matches AND proof.acceptance_matches AND proof.reconciliation_matches
        AND m.outcome IN ('applied','failed') AND settlement.lease_id=previous.lease_id
        AND settlement.attempt_id=b.attempt_id AND settlement.feed_id=b.feed_id
        AND settlement.settled_at>=b.accepted_at AND settlement.settled_at<previous.expires_at
        AND settlement.settled_at<=s.at) IS TRUE)
    LIMIT 2
  )
  SELECT CASE
    WHEN retained.state='new' AND p_scope=retained.scope AND retained.reuse
    THEN jsonb_build_object('kind','reuse_new','batchId',retained.id,'proofId',retained.proof_id,
      'proofExpiresAt',floor(extract(epoch FROM retained.proof_until)*1000)::bigint,'observationId',retained.observation_id)
    WHEN retained.reconcile
    THEN jsonb_build_object('kind','reconcile','batchId',retained.id,'attemptId',retained.attempt_id,'feedId',retained.feed_id,
      'mappingId',retained.mapping_id,'sellerSku',retained.seller_sku,'marketplace',retained.market,'observationId',retained.observation_id)
      || CASE WHEN retained.previous_lease_id IS NOT NULL
        THEN jsonb_build_object('expectedPreviousLeaseId',retained.previous_lease_id) ELSE '{}'::jsonb END
  END
  FROM retained CROSS JOIN requested wanted
  WHERE (SELECT count(*) FROM retained)=1 AND retained.source_matches
    AND wanted.revision>=retained.credential_revision AND p_scope-'grantRevision'=retained.scope-'grantRevision'
$$;

REVOKE ALL ON FUNCTION jumia_stock_private.read_native_issued_stock_work_hint(jsonb,uuid)
FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMENT ON FUNCTION jumia_stock_private.read_native_issued_stock_work_hint(jsonb,uuid) IS
  'Owner-only retained stock hint; NULL holds. Requires separate exact 192000 revalidation and fresh later 185000 authority before any GET; never dispatch permission.';
COMMIT;
