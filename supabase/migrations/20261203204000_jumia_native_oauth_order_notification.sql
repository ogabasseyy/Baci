-- Dormant native OAuth notification proof. No signer, legacy writer, sender,
-- job, provider quota, or cursor transition is changed by this migration.
BEGIN;

CREATE TABLE jumia_order_private.native_oauth_notification_attempt (
  environment text COLLATE "C" NOT NULL CHECK (environment IN ('production','staging')),
  merchant_id uuid NOT NULL,
  shop_id uuid NOT NULL,
  order_id text COLLATE "C" NOT NULL CHECK (octet_length(order_id) BETWEEN 1 AND 256),
  integration_id uuid NOT NULL,
  family_id uuid NOT NULL,
  window_id uuid NOT NULL,
  lease_id uuid NOT NULL,
  country_code text COLLATE "C" NOT NULL CHECK (country_code IN ('CI','DZ','EG','GH','KE','MA','NG','SN','TN','UG','ZA')),
  canonical_id uuid NOT NULL,
  cache_id uuid NOT NULL,
  attempt_id uuid NOT NULL UNIQUE,
  attempted_at timestamptz NOT NULL CHECK (isfinite(attempted_at)),
  attempt_expires_at timestamptz NOT NULL CHECK (isfinite(attempt_expires_at) AND attempt_expires_at>attempted_at),
  -- The external send fence outlives any particular grant, canonical order
  -- association, country, or retry generation. Never recycle this key.
  PRIMARY KEY(environment,merchant_id,shop_id,order_id)
);
CREATE TABLE jumia_order_private.native_oauth_notification_delivery (
  attempt_id uuid PRIMARY KEY REFERENCES jumia_order_private.native_oauth_notification_attempt(attempt_id),
  delivered_at timestamptz NOT NULL CHECK (isfinite(delivered_at))
);
ALTER TABLE jumia_order_private.native_oauth_notification_attempt ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_order_private.native_oauth_notification_delivery ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER jumia_keep_native_oauth_notification_attempt BEFORE UPDATE OR DELETE ON jumia_order_private.native_oauth_notification_attempt
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER jumia_no_truncate_native_oauth_notification_attempt BEFORE TRUNCATE ON jumia_order_private.native_oauth_notification_attempt
  FOR EACH STATEMENT EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER jumia_keep_native_oauth_notification_delivery BEFORE UPDATE OR DELETE ON jumia_order_private.native_oauth_notification_delivery
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER jumia_no_truncate_native_oauth_notification_delivery BEFORE TRUNCATE ON jumia_order_private.native_oauth_notification_delivery
  FOR EACH STATEMENT EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
REVOKE ALL ON TABLE jumia_order_private.native_oauth_notification_attempt,jumia_order_private.native_oauth_notification_delivery
FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;

-- Deny-only identity normalization at the legacy/native storage boundary.
-- PostgreSQL accepts compact, braced and other equivalent UUID spellings;
-- use the actual bounded UUID parser, not a canonical-text approximation.
CREATE FUNCTION jumia_order_private.legacy_notification_shop_uuid(p_shop text)
RETURNS uuid LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF octet_length(p_shop) NOT BETWEEN 1 AND 256 THEN RETURN NULL; END IF;
  RETURN btrim(p_shop,
    U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')::uuid;
EXCEPTION WHEN invalid_text_representation THEN RETURN NULL;
END $$;

-- The signed SA writer already holds the 189000 merchant FOR UPDATE NOWAIT
-- latch before its INSERT; 203000/202000/198000 holds that very same latch
-- before the OAuth side checks legacy receipts. The VOLATILE trigger sees
-- commits after that latch, not the outer statement's earlier snapshot.
-- No shared cache tuple, association, or new lock order is needed.
CREATE FUNCTION jumia_order_private.guard_sa_notification_oauth_attempt()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE normalized_shop uuid;
BEGIN
  normalized_shop:=jumia_order_private.legacy_notification_shop_uuid(NEW.shop_id);
  -- Older non-UUID shop keys cannot match a native OAuth shop UUID.
  IF normalized_shop IS NULL THEN RETURN NEW; END IF;
  IF EXISTS (SELECT FROM jumia_order_private.native_oauth_notification_attempt a
    WHERE a.environment=NEW.environment AND a.merchant_id=NEW.merchant_id AND a.shop_id=normalized_shop
      AND a.order_id=NEW.order_id COLLATE "C") THEN RAISE lock_not_available; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER jumia_guard_work_delivery_oauth_fence BEFORE INSERT ON jumia_order_private.notification_receipt
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_sa_notification_oauth_attempt();

-- Pin the 203000 canonical/cache/member and current lease through the caller's
-- transaction. This is a fixed internal verifier, never a send capability.
-- No result for conflicting evidence, including an older lane's receipt.
CREATE FUNCTION jumia_order_private.lock_native_oauth_order_notification(p_lease uuid,p_order text,p_canonical uuid)
RETURNS TABLE(origin jumia_order_private.native_oauth_order_effect,opened_at timestamptz,expires_at timestamptz,
  attempt_id uuid,attempted_at timestamptz,delivered_at timestamptz)
LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE a jumia_order_private.native_oauth_notification_attempt; sampled timestamptz;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
    OR octet_length(p_order) NOT BETWEEN 1 AND 256
    OR p_lease IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')
    OR p_canonical IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')
    OR jumia_order_private.lock_native_oauth_order_effect(p_lease,p_order,p_canonical) IS NOT TRUE THEN RETURN; END IF;

  SELECT e.* INTO origin FROM jumia_order_private.lease l
    JOIN jumia_order_private.native_oauth_order_effect e ON e.window_id=l.work_window_id AND e.lease_id=l.id
      AND e.order_id=p_order COLLATE "C" AND e.canonical_id=p_canonical
    JOIN public.jumia_orders j ON j.id=e.cache_id AND j.baci_order_id=e.canonical_id
      AND j.notification_sent IS FALSE
    WHERE l.id=p_lease AND l.state='open' AND l.marketplace_key='oauth' AND l.authorization_id IS NULL
      AND l.oauth_family_id=e.family_id AND l.environment=e.environment AND l.merchant_id=e.merchant_id
      AND l.integration_id=e.integration_id AND l.shop_id=e.shop_id::text AND l.order_countries ? e.country_code;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT l.opened_at,l.expires_at INTO opened_at,expires_at FROM jumia_order_private.lease l WHERE l.id=p_lease;
  IF NOT FOUND THEN RETURN; END IF;
  IF EXISTS (SELECT FROM jumia_order_private.notification_receipt n WHERE n.environment=origin.environment
    AND n.merchant_id=origin.merchant_id AND n.order_id=origin.order_id
    AND jumia_order_private.legacy_notification_shop_uuid(n.shop_id)=origin.shop_id) THEN RETURN; END IF;

  SELECT n.* INTO a FROM jumia_order_private.native_oauth_notification_attempt n
    WHERE n.environment=origin.environment AND n.merchant_id=origin.merchant_id AND n.shop_id=origin.shop_id
      AND n.order_id=origin.order_id FOR SHARE NOWAIT;
  IF FOUND THEN
    IF ROW(a.integration_id,a.family_id,a.window_id,a.lease_id,a.country_code,a.canonical_id,a.cache_id,a.attempt_expires_at)
      IS DISTINCT FROM ROW(origin.integration_id,origin.family_id,origin.window_id,origin.lease_id,origin.country_code,
        origin.canonical_id,origin.cache_id,expires_at) OR a.attempted_at<opened_at THEN RETURN; END IF;
    attempt_id:=a.attempt_id;
    attempted_at:=a.attempted_at;
    SELECT d.delivered_at INTO delivered_at FROM jumia_order_private.native_oauth_notification_delivery d
      WHERE d.attempt_id=a.attempt_id FOR SHARE NOWAIT;
    IF FOUND AND (delivered_at<a.attempted_at OR delivered_at>=a.attempt_expires_at) THEN RETURN; END IF;
  END IF;
  sampled:=clock_timestamp();
  IF sampled<opened_at OR sampled>=expires_at OR sampled<attempted_at OR sampled<delivered_at
    OR private.merchant_has_marketplace_sync_v1(origin.merchant_id,sampled) IS NOT TRUE THEN RETURN; END IF;
  RETURN NEXT;
EXCEPTION WHEN data_exception OR lock_not_available OR serialization_failure THEN RETURN;
END $$;

CREATE FUNCTION jumia_order_private.claim_native_oauth_order_notification(p_lease uuid,p_order text,p_canonical uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE pinned record; sampled timestamptz; finished timestamptz; permit uuid; deadline_ms bigint; reply jsonb;
BEGIN
  IF current_setting('synchronous_commit')<>'on' OR current_setting('fsync')<>'on' THEN RETURN NULL; END IF;
  SELECT * INTO pinned FROM jumia_order_private.lock_native_oauth_order_notification(p_lease,p_order,p_canonical);
  IF NOT FOUND THEN RETURN NULL; END IF;
  sampled:=clock_timestamp();
  IF sampled<pinned.opened_at OR sampled>=pinned.expires_at THEN RETURN NULL; END IF;
  deadline_ms:=floor(extract(epoch FROM pinned.expires_at)*1000)::bigint;
  IF pinned.attempt_id IS NULL THEN
    IF deadline_ms<=floor(extract(epoch FROM sampled)*1000) THEN RETURN NULL; END IF;
    INSERT INTO jumia_order_private.native_oauth_notification_attempt(environment,merchant_id,shop_id,order_id,integration_id,
      family_id,window_id,lease_id,country_code,canonical_id,cache_id,attempt_id,attempted_at,attempt_expires_at)
    VALUES((pinned.origin).environment,(pinned.origin).merchant_id,(pinned.origin).shop_id,(pinned.origin).order_id,
      (pinned.origin).integration_id,(pinned.origin).family_id,(pinned.origin).window_id,(pinned.origin).lease_id,
      (pinned.origin).country_code,(pinned.origin).canonical_id,(pinned.origin).cache_id,gen_random_uuid(),sampled,pinned.expires_at)
    ON CONFLICT DO NOTHING RETURNING attempt_id INTO permit;
    IF NOT FOUND THEN RETURN NULL; END IF;
    reply:=jsonb_build_object('status','claimed','attemptId',permit,'expiresAt',deadline_ms);
  ELSIF pinned.delivered_at IS NOT NULL AND pinned.delivered_at<=sampled THEN
    reply:='{"status":"delivered"}'::jsonb;
  ELSE RETURN NULL;
  END IF;
  finished:=clock_timestamp();
  IF finished<sampled OR finished>=pinned.expires_at OR deadline_ms<=floor(extract(epoch FROM finished)*1000)
    OR private.merchant_has_marketplace_sync_v1((pinned.origin).merchant_id,finished) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN reply;
EXCEPTION WHEN data_exception OR lock_not_available OR serialization_failure THEN RETURN NULL;
END $$;

CREATE FUNCTION jumia_order_private.confirm_native_oauth_order_notification(p_lease uuid,p_order text,p_canonical uuid,p_attempt uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE pinned record; sampled timestamptz; finished timestamptz;
BEGIN
  IF current_setting('synchronous_commit')<>'on' OR current_setting('fsync')<>'on'
    OR p_attempt IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff') THEN RETURN NULL; END IF;
  SELECT * INTO pinned FROM jumia_order_private.lock_native_oauth_order_notification(p_lease,p_order,p_canonical);
  IF NOT FOUND OR pinned.attempt_id IS DISTINCT FROM p_attempt OR pinned.delivered_at IS NOT NULL THEN RETURN NULL; END IF;
  sampled:=clock_timestamp();
  IF sampled<pinned.attempted_at OR sampled>=pinned.expires_at THEN RETURN NULL; END IF;
  INSERT INTO jumia_order_private.native_oauth_notification_delivery(attempt_id,delivered_at) VALUES(p_attempt,sampled)
    ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN NULL; END IF;
  finished:=clock_timestamp();
  IF finished<sampled OR finished>=pinned.expires_at
    OR private.merchant_has_marketplace_sync_v1((pinned.origin).merchant_id,finished) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN '{"status":"delivered"}'::jsonb;
EXCEPTION WHEN data_exception OR lock_not_available OR serialization_failure THEN RETURN NULL;
END $$;

-- Future finish must call before retiring the active originating lease. This
-- validates durable presence only, and cannot mint or return any attempt.
CREATE FUNCTION jumia_order_private.native_oauth_order_notification_delivered(p_lease uuid,p_order text,p_canonical uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE pinned record; sampled timestamptz;
BEGIN
  SELECT * INTO pinned FROM jumia_order_private.lock_native_oauth_order_notification(p_lease,p_order,p_canonical);
  IF NOT FOUND OR pinned.delivered_at IS NULL THEN RETURN false; END IF;
  sampled:=clock_timestamp();
  RETURN (sampled>=pinned.delivered_at AND sampled<pinned.expires_at
    AND private.merchant_has_marketplace_sync_v1((pinned.origin).merchant_id,sampled)) IS TRUE;
EXCEPTION WHEN data_exception OR lock_not_available OR serialization_failure THEN RETURN false;
END $$;

REVOKE ALL ON FUNCTION jumia_order_private.legacy_notification_shop_uuid(text),
  jumia_order_private.guard_sa_notification_oauth_attempt(),
  jumia_order_private.lock_native_oauth_order_notification(uuid,text,uuid),
  jumia_order_private.claim_native_oauth_order_notification(uuid,text,uuid),
  jumia_order_private.confirm_native_oauth_order_notification(uuid,text,uuid,uuid),
  jumia_order_private.native_oauth_order_notification_delivered(uuid,text,uuid)
FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMENT ON FUNCTION jumia_order_private.claim_native_oauth_order_notification(uuid,text,uuid) IS
  'A new provisional attempt is not a send permit until the exact durable COMMIT is acknowledged. NULL holds.';
COMMIT;
