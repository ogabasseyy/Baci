-- Compare a fresh item sample against native persistence and delivery evidence.
-- This owner-only dormant operation takes locks but creates no receipt or write.
BEGIN;

CREATE FUNCTION jumia_order_private.verify_completed_work_member_sample(
  p_lease uuid,p_order text,p_listing text,p_projection jsonb,p_items jsonb,p_cache_frame jsonb
) RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  l jumia_order_private.lease;
  r jumia_order_private.work_import;
  prior_frame bytea;
  full_frame jsonb;
BEGIN
  IF octet_length(p_order) NOT BETWEEN 1 AND 256 OR octet_length(p_listing)<>74
    OR octet_length(p_projection::text)>32768 OR octet_length(p_items::text)>524288
    OR jumia_order_private.work_cache_frame_matches(p_projection,p_items,p_cache_frame) IS NOT TRUE
  THEN RETURN false; END IF;
  l:=jumia_order_private.lock_work_lease(p_lease);
  IF l.id IS NULL OR NOT EXISTS(SELECT FROM jumia_order_private.work_window
    WHERE id=l.work_window_id AND verified_lease_id=l.id) THEN RETURN false; END IF;
  SELECT w.* INTO r FROM jumia_order_private.work_member m JOIN jumia_order_private.work_import w
    ON w.window_id=m.window_id AND w.order_id=m.order_id
    WHERE m.window_id=l.work_window_id AND m.order_id=p_order AND m.listing_fingerprint=p_listing
    FOR SHARE OF m,w NOWAIT;
  IF NOT FOUND OR r.input_digest<>sha256(convert_to(jsonb_build_array(p_projection,p_items)::text,'UTF8'))
  THEN RETURN false; END IF;
  SELECT f.frame_digest INTO prior_frame FROM jumia_order_private.work_cache_frame f
    WHERE f.window_id=l.work_window_id AND f.order_id=p_order FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  full_frame:=p_cache_frame||jsonb_build_object('merchant_id',l.merchant_id,'jumia_order_id',p_order,
    'jumia_shop_id',l.shop_id,'marketplace_key',l.marketplace_key,'baci_order_id',r.canonical_id);
  IF prior_frame<>sha256(convert_to(full_frame::text,'UTF8'))
    OR jumia_order_private.work_member_status(l,p_order) IS DISTINCT FROM 'completed'
  THEN RETURN false; END IF;
  RETURN jumia_order_private.work_scope_live(l) IS TRUE;
EXCEPTION WHEN data_exception OR lock_not_available THEN RETURN false;
END $$;

REVOKE ALL ON FUNCTION jumia_order_private.verify_completed_work_member_sample(uuid,text,text,jsonb,jsonb,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler;
COMMIT;
