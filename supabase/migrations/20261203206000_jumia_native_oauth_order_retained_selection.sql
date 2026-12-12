-- Dormant owner-only read of the independently committed first OAuth lease.
-- A NULL is a hold, never an open/renewal decision or provider authority.
BEGIN;

CREATE FUNCTION jumia_order_private.read_retained_native_oauth_order_selection(p_scope jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  merchant uuid; integration uuid; shop uuid; family uuid; wanted_revision bigint; wanted_environment text;
  initial_window uuid; l jumia_order_private.lease; w jumia_order_private.work_window;
  live_lease jumia_order_private.lease;
  config jsonb:='{}'; receipt jsonb; expiry_ms bigint; sampled timestamptz;
BEGIN
  -- A dedicated native transaction can set durability and inspect fsync
  -- before this call. Do not admit a transaction with provisional work of
  -- its own (including an open done in a PL/pgSQL subtransaction).
  IF current_setting('transaction_isolation')<>'read committed'
    OR current_setting('transaction_read_only')<>'off'
    OR pg_current_xact_id_if_assigned() IS NOT NULL
    OR jsonb_typeof(p_scope)<>'object' OR octet_length(p_scope::text)>2048
    OR p_scope->>'connectionType' IS DISTINCT FROM 'oauth' THEN RETURN NULL; END IF;
  merchant:=(p_scope->>'merchantId')::uuid;
  integration:=(p_scope->>'integrationId')::uuid;
  shop:=(p_scope->>'shopId')::uuid;
  family:=(p_scope->>'familyId')::uuid;
  wanted_revision:=(p_scope->>'grantRevision')::bigint;
  wanted_environment:=p_scope->>'environment';
  IF wanted_revision IS NULL OR wanted_revision<=0 OR wanted_environment IS NULL
    OR wanted_environment COLLATE "C" NOT IN ('production','staging')
    OR EXISTS(SELECT FROM unnest(ARRAY[merchant,integration,shop,family]) AS id
      WHERE id IS NULL OR id IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff'))
    OR p_scope IS DISTINCT FROM jsonb_build_object('merchantId',merchant,'integrationId',integration,'shopId',shop,
      'environment',wanted_environment,'connectionType','oauth','familyId',family,'grantRevision',wanted_revision::text)
    THEN RETURN NULL; END IF;

  -- The partial unique index allows one active window for this integration.
  -- Match scope without locks first; only the reviewed validator acquires
  -- window -> lease -> merchant/source/checkpoint/seal locks in its order.
  SELECT x.id INTO initial_window
    FROM jumia_order_private.work_window x JOIN jumia_order_private.lease a
      ON a.id=x.active_lease_id AND a.work_window_id=x.id AND a.integration_id=x.integration_id
    WHERE x.integration_id=integration AND x.finished_at IS NULL AND x.superseded_by IS NULL
      AND x.id=x.active_lease_id AND a.state='open' AND a.authorization_id IS NULL AND a.country_code IS NULL
      AND a.marketplace_key='oauth' AND a.merchant_id=merchant AND a.shop_id COLLATE "C"=shop::text
      AND a.environment=wanted_environment COLLATE "C" AND a.oauth_family_id=family AND a.revision=wanted_revision;
  IF NOT FOUND THEN RETURN NULL; END IF;

  l:=jumia_order_private.lock_native_oauth_order_lease(initial_window);
  IF l.id IS DISTINCT FROM initial_window OR l.work_window_id IS DISTINCT FROM initial_window
    OR p_scope IS DISTINCT FROM jsonb_build_object('merchantId',l.merchant_id,'integrationId',l.integration_id,'shopId',l.shop_id,
      'environment',l.environment,'connectionType','oauth','familyId',l.oauth_family_id,'grantRevision',l.revision::text)
    THEN RETURN NULL; END IF;
  -- 200000 inserts the lease and its immutable 189000 use in the same
  -- subtransaction, then validates the persisted receipt. The current-scope
  -- validator alone can accept a later version with rewritten valid bounds.
  -- Use the locked original lease tuple, not the separately mutable window.
  IF NOT EXISTS(SELECT FROM jumia_order_private.lease a JOIN jumia_order_private.native_observation_use u
    ON u.lease_id=a.id
    WHERE a.id=l.id AND a.xmin=u.xmin AND a.xmin NOT IN ('0'::xid,'1'::xid,'2'::xid))
    THEN RETURN NULL; END IF;
  SELECT * INTO w FROM jumia_order_private.work_window x
    WHERE x.id=l.work_window_id AND x.active_lease_id=l.id AND x.integration_id=l.integration_id
      AND x.finished_at IS NULL AND x.superseded_by IS NULL;
  IF NOT FOUND OR l.prior_cursor IS NULL OR NOT isfinite(l.prior_cursor) OR NOT isfinite(w.lower_cursor)
    OR NOT isfinite(l.upper_cursor) OR NOT isfinite(l.expires_at) OR NOT isfinite(l.opened_at)
    OR l.prior_cursor<>date_trunc('second',l.prior_cursor) OR w.lower_cursor<>date_trunc('second',w.lower_cursor)
    OR l.upper_cursor<>date_trunc('second',l.upper_cursor) OR l.upper_cursor>l.opened_at
    OR w.lower_cursor NOT BETWEEN greatest('epoch'::timestamptz,l.prior_cursor-interval '10 minutes') AND l.prior_cursor
    OR l.upper_cursor<=l.prior_cursor OR l.upper_cursor>l.prior_cursor+interval '1 day'
    OR jsonb_typeof(l.prior_config) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;

  IF l.prior_config ? 'orders' THEN
    IF l.prior_config->'orders' IS DISTINCT FROM 'true'::jsonb THEN RETURN NULL; END IF;
    config:=jsonb_build_object('orders',true);
  END IF;
  IF l.prior_config ? 'stock' THEN
    IF jsonb_typeof(l.prior_config->'stock') IS DISTINCT FROM 'boolean' THEN RETURN NULL; END IF;
    config:=config||jsonb_build_object('stock',l.prior_config->'stock');
  END IF;
  expiry_ms:=floor(extract(epoch FROM l.expires_at)*1000)::bigint;
  IF expiry_ms NOT BETWEEN 1 AND 9007199254740991 THEN RETURN NULL; END IF;
  receipt:=jsonb_build_object(
    'windowId',w.id,'leaseId',l.id,'credentialVersion',l.revision::text,
    'priorCursor',to_char(l.prior_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'updatedAfter',to_char(w.lower_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'checkpoint',to_char(l.upper_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'expiresAt',expiry_ms,'environment',l.environment,
    'row',jsonb_build_object(
      'id',l.integration_id,'merchant_id',l.merchant_id,'shop_id',l.shop_id,
      'country_code',NULL,'marketplace_key',l.marketplace_key,
      'connection_method','oauth','jumia_authorization_id',NULL,
      'sync_config',config,'platform','jumia','is_active',true),
    'oauthAuthority',jsonb_build_object('connectionType','oauth','shopId',l.shop_id,
      'familyId',l.oauth_family_id,'credentialVersion',l.revision::text,'orderCountries',l.order_countries));

  -- Revalidate the exact live frame, not a replacement or a fresh nonce.
  live_lease:=jumia_order_private.lock_native_oauth_order_lease(l.id);
  sampled:=clock_timestamp();
  IF live_lease IS DISTINCT FROM l OR NOT EXISTS(SELECT FROM jumia_order_private.work_window x WHERE x.id=w.id AND x=w)
    OR sampled<l.opened_at OR floor(extract(epoch FROM sampled)*1000)>=expiry_ms
    OR private.merchant_has_marketplace_sync_v1(l.merchant_id,sampled) IS NOT TRUE THEN RETURN NULL; END IF;
  RETURN receipt;
EXCEPTION WHEN data_exception OR lock_not_available OR serialization_failure THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION jumia_order_private.read_retained_native_oauth_order_selection(jsonb)
FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMENT ON FUNCTION jumia_order_private.read_retained_native_oauth_order_selection(jsonb) IS
  'Owner-only current initial OAuth selection receipt for the exact already-committed scope; no issuance or effects.';
COMMIT;
