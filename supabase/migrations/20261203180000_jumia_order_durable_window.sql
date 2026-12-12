-- Dormant owner-only bridge. No signer, role grant, provider transport, or schedule.
BEGIN;

CREATE TABLE jumia_order_private.work_window (
  id uuid PRIMARY KEY,
  integration_id uuid NOT NULL,
  active_lease_id uuid NOT NULL UNIQUE,
  lower_cursor timestamptz NOT NULL CHECK (isfinite(lower_cursor) AND lower_cursor=date_trunc('second',lower_cursor)),
  manifest_attested boolean NOT NULL DEFAULT false,
  verified_lease_id uuid CHECK (verified_lease_id=active_lease_id),
  overflow_reason text COLLATE "C" CHECK (overflow_reason IN ('manifest_limit','item_budget')),
  superseded_by uuid REFERENCES jumia_order_private.work_window(id) DEFERRABLE INITIALLY DEFERRED,
  finished_at timestamptz,
  CHECK (finished_at IS NULL OR superseded_by IS NULL),
  CHECK (verified_lease_id IS NULL OR (overflow_reason IS NULL AND superseded_by IS NULL))
);
CREATE UNIQUE INDEX jumia_order_one_live_work_window ON jumia_order_private.work_window(integration_id)
  WHERE finished_at IS NULL AND superseded_by IS NULL;
CREATE UNIQUE INDEX jumia_order_work_successor ON jumia_order_private.work_window(superseded_by) WHERE superseded_by IS NOT NULL;

ALTER TABLE jumia_order_private.lease ADD COLUMN work_window_id uuid REFERENCES jumia_order_private.work_window(id);
CREATE INDEX jumia_order_work_lease_window ON jumia_order_private.lease(work_window_id) WHERE work_window_id IS NOT NULL;
-- The older public cursor API does not prove child revisions. It must never
-- be able to finish a lease issued by this bridge, including an empty window.
ALTER TABLE jumia_order_private.lease ADD CONSTRAINT jumia_work_window_private_finish CHECK (work_window_id IS NULL OR NOT page_complete);

CREATE TABLE jumia_order_private.work_member (
  window_id uuid NOT NULL REFERENCES jumia_order_private.work_window(id),
  order_id text COLLATE "C" NOT NULL CHECK (octet_length(order_id) BETWEEN 1 AND 256 AND order_id=btrim(order_id)),
  updated_at_text text COLLATE "C" NOT NULL CHECK (octet_length(updated_at_text) BETWEEN 1 AND 256),
  listing_fingerprint text COLLATE "C" NOT NULL CHECK (listing_fingerprint ~ '^v1:sha256:[0-9a-f]{64}$' AND length(listing_fingerprint)=74),
  total_items integer NOT NULL CHECK (total_items BETWEEN 1 AND 128),
  PRIMARY KEY (window_id,order_id)
);
CREATE TABLE jumia_order_private.work_import (
  window_id uuid NOT NULL,
  order_id text COLLATE "C" NOT NULL,
  input_digest bytea NOT NULL CHECK (octet_length(input_digest)=32),
  canonical_id uuid NOT NULL,
  canonical_xmin xid NOT NULL,
  item_count integer NOT NULL CHECK (item_count BETWEEN 1 AND 128),
  item_versions jsonb NOT NULL CHECK (jsonb_typeof(item_versions)='array' AND jsonb_array_length(item_versions)=item_count),
  recorded_xid bigint NOT NULL,
  PRIMARY KEY (window_id,order_id),
  FOREIGN KEY (window_id,order_id) REFERENCES jumia_order_private.work_member(window_id,order_id)
);
ALTER TABLE jumia_order_private.work_window ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_order_private.work_member ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_order_private.work_import ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION jumia_order_private.work_scope_live(l jumia_order_private.lease) RETURNS boolean
LANGUAGE plpgsql VOLATILE STRICT SET search_path='' AS $$
DECLARE deadline timestamptz:=jumia_order_private.lock_scope(l); sampled timestamptz:=clock_timestamp();
BEGIN
  RETURN deadline IS NOT NULL AND sampled>=l.opened_at AND sampled<deadline;
END $$;

CREATE FUNCTION jumia_order_private.open_work_window(
  p_integration uuid,p_environment text,p_upper timestamptz,p_expires timestamptz
) RETURNS uuid LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE l jumia_order_private.lease; at_time timestamptz:=clock_timestamp();
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR NOT isfinite(p_upper) OR NOT isfinite(p_expires)
    OR p_environment NOT IN ('staging','production') OR p_upper<>date_trunc('second',p_upper)
    OR p_upper>at_time OR p_expires<=at_time OR p_expires>at_time+interval '5 minutes' THEN RETURN NULL; END IF;
  -- No OAuth marker, sibling or unverified family confers an operational grant.
  SELECT gen_random_uuid(),i.merchant_id,i.id,a.id,p_environment,i.shop_id,i.marketplace_key,i.country_code,
    a.rotation_version,i.xmin,a.xmin,i.last_sync_at,i.sync_config,p_upper,at_time,p_expires,false,'open',NULL::uuid
    INTO l FROM public.marketplace_integrations i JOIN public.jumia_authorizations a ON a.id=i.jumia_authorization_id AND a.merchant_id=i.merchant_id
    WHERE i.id=p_integration AND i.platform='jumia' AND i.is_active AND i.connection_method='self_authorization'
      AND i.country_code='NG' AND lower(i.shop_id COLLATE "C") NOT IN ('default','oauth')
      AND lower(i.marketplace_key COLLATE "C") NOT IN ('default','oauth') AND i.last_sync_at IS NOT NULL
      AND isfinite(i.last_sync_at) AND p_upper>i.last_sync_at AND p_upper<=i.last_sync_at+interval '1 day';
  IF NOT FOUND OR jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RETURN NULL; END IF;
  l.work_window_id:=l.id;
  INSERT INTO jumia_order_private.work_window(id,integration_id,active_lease_id,lower_cursor)
    VALUES(l.id,l.integration_id,l.id,date_trunc('second',greatest('epoch'::timestamptz,l.prior_cursor-interval '10 minutes')));
  INSERT INTO jumia_order_private.lease SELECT (l).*;
  IF jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN l.id;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN NULL;
END $$;

CREATE FUNCTION jumia_order_private.renew_work_window(p_window uuid,p_old_lease uuid,p_expires timestamptz)
RETURNS uuid LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE l jumia_order_private.lease; at_time timestamptz:=clock_timestamp();
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR NOT isfinite(p_expires)
    OR p_expires<=at_time OR p_expires>at_time+interval '5 minutes' THEN RETURN NULL; END IF;
  PERFORM 1 FROM jumia_order_private.work_window WHERE id=p_window AND active_lease_id=p_old_lease
    AND finished_at IS NULL AND superseded_by IS NULL FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO l FROM jumia_order_private.lease WHERE id=p_old_lease AND work_window_id=p_window FOR UPDATE NOWAIT;
  IF NOT FOUND OR l.state='finished' OR (l.state='open' AND at_time<l.expires_at) THEN RETURN NULL; END IF;
  l.id:=gen_random_uuid(); l.opened_at:=at_time; l.expires_at:=p_expires; l.state:='open';
  IF jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RETURN NULL; END IF;
  UPDATE jumia_order_private.lease SET state='failed' WHERE id=p_old_lease;
  INSERT INTO jumia_order_private.lease SELECT (l).*;
  UPDATE jumia_order_private.work_window SET active_lease_id=l.id,verified_lease_id=NULL,overflow_reason=NULL WHERE id=p_window;
  IF jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN l.id;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN NULL;
END $$;

CREATE FUNCTION jumia_order_private.lock_work_lease(p_lease uuid) RETURNS jumia_order_private.lease
LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE w jumia_order_private.work_window; l jumia_order_private.lease;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN RETURN NULL; END IF;
  SELECT * INTO w FROM jumia_order_private.work_window WHERE active_lease_id=p_lease
    AND finished_at IS NULL AND superseded_by IS NULL FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO l FROM jumia_order_private.lease WHERE id=p_lease AND work_window_id=w.id AND integration_id=w.integration_id FOR UPDATE NOWAIT;
  IF NOT FOUND OR jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RETURN NULL; END IF;
  RETURN l;
END $$;

-- A fresh, exact overflow observation can shrink only the upper bound. Old
-- windows and their manifests stay retained, but their leases never revive.
CREATE FUNCTION jumia_order_private.contract_work_window(p_lease uuid,p_upper timestamptz,p_expires timestamptz)
RETURNS uuid LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE old_lease jumia_order_private.lease; successor jumia_order_private.lease; w jumia_order_private.work_window;
  at_time timestamptz:=clock_timestamp();
BEGIN
  IF NOT isfinite(p_upper) OR p_upper<>date_trunc('second',p_upper) OR NOT isfinite(p_expires)
    OR p_expires<=at_time OR p_expires>at_time+interval '5 minutes' THEN RETURN NULL; END IF;
  old_lease:=jumia_order_private.lock_work_lease(p_lease);
  IF old_lease.id IS NULL OR p_upper<=old_lease.prior_cursor OR p_upper>=old_lease.upper_cursor THEN RETURN NULL; END IF;
  SELECT * INTO w FROM jumia_order_private.work_window WHERE id=old_lease.work_window_id;
  IF w.overflow_reason IS NULL OR EXISTS(SELECT FROM jumia_order_private.work_import WHERE window_id=w.id)
    OR EXISTS(SELECT FROM jumia_order_private.lease history JOIN jumia_order_private.member m ON m.lease_id=history.id
      WHERE history.work_window_id=w.id) THEN RETURN NULL; END IF;
  successor:=old_lease;
  successor.id:=gen_random_uuid(); successor.work_window_id:=successor.id;
  successor.upper_cursor:=p_upper; successor.opened_at:=at_time; successor.expires_at:=p_expires;
  UPDATE jumia_order_private.lease SET state='failed' WHERE id=old_lease.id;
  UPDATE jumia_order_private.work_window SET superseded_by=successor.id,verified_lease_id=NULL WHERE id=w.id;
  INSERT INTO jumia_order_private.work_window(id,integration_id,active_lease_id,lower_cursor)
    VALUES(successor.id,successor.integration_id,successor.id,w.lower_cursor);
  INSERT INTO jumia_order_private.lease SELECT (successor).*;
  IF jumia_order_private.work_scope_live(old_lease) IS NOT TRUE OR jumia_order_private.work_scope_live(successor) IS NOT TRUE
    THEN RAISE lock_not_available; END IF;
  RETURN successor.id;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN NULL;
END $$;

-- The parent lock conflicts with the KEY SHARE acquired by the immediate FK
-- on insertion/reparenting. Only then take a fresh statement snapshot of the
-- complete indexed child set and share-lock its actual physical tuples.
CREATE FUNCTION jumia_order_private.work_item_versions(p_canonical uuid) RETURNS jsonb
LANGUAGE sql VOLATILE STRICT SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_array(t.id,t.xmin::text) ORDER BY t.id),'[]'::jsonb)
  FROM (SELECT c.id,c.xmin FROM public.order_items c WHERE c.order_id=p_canonical ORDER BY c.id LIMIT 129 FOR SHARE NOWAIT) t
$$;

CREATE FUNCTION jumia_order_private.verify_work_import(l jumia_order_private.lease,r jumia_order_private.work_import)
RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SET search_path='' AS $$
BEGIN
  IF l.work_window_id IS DISTINCT FROM r.window_id OR txid_current()-r.recorded_xid NOT BETWEEN 0 AND 2147483647 THEN RETURN false; END IF;
  PERFORM 1 FROM public.orders o WHERE o.id=r.canonical_id AND o.xmin=r.canonical_xmin AND o.merchant_id=l.merchant_id
    AND o.external_source='jumia' AND o.external_id COLLATE "C"=r.order_id
    AND o.import_metadata @> jsonb_build_object('platform','jumia','shopId',l.shop_id,'marketplaceKey',l.marketplace_key,
      'jumiaOrderId',r.order_id,'workIntegrationId',l.integration_id,'workAuthorizationId',l.authorization_id,'workEnvironment',l.environment)
    FOR UPDATE NOWAIT;
  RETURN FOUND AND jumia_order_private.work_item_versions(r.canonical_id)=r.item_versions;
END $$;

-- Existing signed cache/notification RPCs retain their ACLs. On a durable
-- lease their writes must additionally pin the exact import-time child set.
CREATE FUNCTION jumia_order_private.guard_work_receipt() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE lease_key uuid; l jumia_order_private.lease; r jumia_order_private.work_import;
BEGIN
  IF TG_TABLE_NAME='member' THEN lease_key:=NEW.lease_id;
  ELSE lease_key:=NEW.attempt_lease_id; END IF;
  SELECT * INTO l FROM jumia_order_private.lease WHERE id=lease_key;
  IF l.work_window_id IS NULL THEN RETURN NEW; END IF;
  IF l.state<>'open' OR NOT EXISTS(SELECT FROM jumia_order_private.work_window w WHERE w.id=l.work_window_id
      AND w.active_lease_id=l.id AND w.verified_lease_id=l.id AND w.finished_at IS NULL AND w.superseded_by IS NULL)
    THEN RAISE lock_not_available; END IF;
  SELECT * INTO r FROM jumia_order_private.work_import WHERE window_id=l.work_window_id AND order_id=NEW.order_id
    AND canonical_id=NEW.baci_order_id FOR SHARE NOWAIT;
  IF NOT FOUND OR jumia_order_private.verify_work_import(l,r) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  IF TG_TABLE_NAME='member' THEN
    IF NEW.canonical_xmin IS DISTINCT FROM r.canonical_xmin THEN RAISE lock_not_available; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER jumia_guard_work_cache_stamp BEFORE INSERT OR UPDATE ON jumia_order_private.member
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_work_receipt();
CREATE TRIGGER jumia_guard_work_delivery BEFORE INSERT OR UPDATE ON jumia_order_private.notification_receipt
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_work_receipt();

-- An intact cache is a physical receipt from this exact durable window.
CREATE FUNCTION jumia_order_private.work_cache_receipt(l jumia_order_private.lease,r jumia_order_private.work_import)
RETURNS jumia_order_private.member LANGUAGE plpgsql VOLATILE STRICT SET search_path='' AS $$
DECLARE m jumia_order_private.member;
BEGIN
  SELECT x.* INTO m FROM jumia_order_private.lease history JOIN jumia_order_private.member x ON x.lease_id=history.id
    JOIN public.jumia_orders j ON j.id=x.cache_id AND j.xmin=x.cache_xmin AND j.baci_order_id=r.canonical_id
    JOIN jumia_order_private.cache_binding b ON b.cache_id=j.id AND b.merchant_id=l.merchant_id AND b.integration_id=l.integration_id
      AND b.authorization_id=l.authorization_id AND b.environment=l.environment AND b.shop_id=l.shop_id AND b.country_code=l.country_code
      AND b.marketplace_key=l.marketplace_key AND b.order_id=r.order_id AND b.baci_order_id=r.canonical_id
    WHERE history.work_window_id=l.work_window_id AND x.order_id=r.order_id AND x.baci_order_id=r.canonical_id
      AND x.canonical_xmin=r.canonical_xmin AND x.written_digest IS NOT NULL AND j.merchant_id=l.merchant_id
      AND j.jumia_shop_id=l.shop_id AND j.marketplace_key=l.marketplace_key AND j.jumia_order_id COLLATE "C"=r.order_id
    ORDER BY x.lease_id LIMIT 1 FOR SHARE OF x,j,b NOWAIT;
  IF FOUND THEN RETURN m; END IF;
  IF EXISTS(SELECT FROM jumia_order_private.lease history JOIN jumia_order_private.member x ON x.lease_id=history.id
    WHERE history.work_window_id=l.work_window_id AND x.order_id=r.order_id AND x.written_digest IS NOT NULL)
    THEN RAISE lock_not_available; END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION jumia_order_private.work_member_status(l jumia_order_private.lease,p_order text) RETURNS text
LANGUAGE plpgsql VOLATILE STRICT SET search_path='' AS $$
DECLARE r jumia_order_private.work_import; m jumia_order_private.member; n jumia_order_private.notification_receipt;
BEGIN
  SELECT * INTO r FROM jumia_order_private.work_import WHERE window_id=l.work_window_id AND order_id=p_order FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN 'pending'; END IF;
  IF jumia_order_private.verify_work_import(l,r) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  m:=jumia_order_private.work_cache_receipt(l,r);
  SELECT * INTO n FROM jumia_order_private.notification_receipt WHERE environment=l.environment AND merchant_id=l.merchant_id
    AND shop_id=l.shop_id AND marketplace_key=l.marketplace_key AND order_id=p_order FOR SHARE NOWAIT;
  IF NOT FOUND THEN
    IF m.cache_id IS NOT NULL AND EXISTS (SELECT FROM public.jumia_orders WHERE id=m.cache_id AND notification_sent IS TRUE)
      THEN RAISE lock_not_available; END IF;
    RETURN 'pending';
  END IF;
  IF m.cache_id IS NULL OR n.baci_order_id<>r.canonical_id OR n.delivered_at IS NULL OR n.delivered_at>clock_timestamp()
    THEN RAISE lock_not_available; END IF;
  RETURN 'completed';
END $$;

-- Match the final bridge ACLs before making this foundation visible.
REVOKE ALL ON ALL TABLES IN SCHEMA jumia_order_private FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA jumia_order_private FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler;
COMMIT;
