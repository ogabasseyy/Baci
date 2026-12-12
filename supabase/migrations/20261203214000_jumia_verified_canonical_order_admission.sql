-- Only the already verified scheduler import edges may admit a canonical row
-- independently of storefront context. No new caller, grant or runtime setting.
BEGIN;

CREATE TABLE jumia_order_private.canonical_insert_permit (
  canonical_id uuid PRIMARY KEY,
  admission_xid xid8 NOT NULL UNIQUE,
  merchant_id uuid NOT NULL,
  provider_order_id text COLLATE "C" NOT NULL,
  metadata_sha256 bytea NOT NULL CHECK (octet_length(metadata_sha256)=32)
);
ALTER TABLE jumia_order_private.canonical_insert_permit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE jumia_order_private.canonical_insert_permit
  FROM PUBLIC, anon, authenticated, service_role, authenticator, jumia_order_scheduler;

CREATE FUNCTION jumia_order_private.issue_canonical_insert_permit(
  p_lease uuid, p_canonical uuid, p_order text, p_listing text, p_metadata jsonb
)
RETURNS boolean
LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path=''
AS $$
DECLARE
  l jumia_order_private.lease;
BEGIN
  -- Both callers already hold the mode-specific scope, lease and member
  -- locks; re-bind the permit to the same verified manifest and member.
  SELECT x.* INTO l
  FROM jumia_order_private.lease x
  JOIN jumia_order_private.work_window w ON w.id=x.work_window_id
  JOIN jumia_order_private.work_member m ON m.window_id=w.id
  WHERE x.id=p_lease AND x.state='open' AND x.expires_at>clock_timestamp()
    AND w.integration_id=x.integration_id AND w.active_lease_id=x.id AND w.verified_lease_id=x.id
    AND w.manifest_attested AND w.finished_at IS NULL AND w.superseded_by IS NULL AND w.overflow_reason IS NULL
    AND m.order_id=p_order COLLATE "C" AND m.listing_fingerprint=p_listing
    AND p_metadata @> jsonb_build_object(
      'platform','jumia','shopId',x.shop_id,'marketplaceKey',x.marketplace_key,
      'jumiaOrderId',p_order,'jumiaUpdatedAt',m.updated_at_text,
      'workIntegrationId',x.integration_id,'workEnvironment',x.environment)
    AND (
      (x.authorization_id IS NOT NULL AND x.oauth_family_id IS NULL
        AND p_metadata @> jsonb_build_object('workAuthorizationId',x.authorization_id)
        AND NOT (p_metadata ?| ARRAY['workOAuthFamilyId','workCountryCode']))
      OR
      (x.authorization_id IS NULL AND x.oauth_family_id IS NOT NULL AND x.order_countries ? m.country_code
        AND p_metadata @> jsonb_build_object('workOAuthFamilyId',x.oauth_family_id,'workCountryCode',m.country_code)
        AND NOT (p_metadata ? 'workAuthorizationId'))
    )
  FOR SHARE OF x,w,m NOWAIT;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  INSERT INTO jumia_order_private.canonical_insert_permit
    (canonical_id,admission_xid,merchant_id,provider_order_id,metadata_sha256)
  VALUES(p_canonical,pg_current_xact_id(),l.merchant_id,p_order,
    sha256(convert_to(p_metadata::text,'UTF8')));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION jumia_order_private.issue_canonical_insert_permit(uuid,uuid,text,text,jsonb)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, jumia_order_scheduler;

-- Make small, fail-closed edits to the effective functions, retaining their
-- ownership, ACLs, settings and all existing non-Jumia trigger branches.
DO $migration$
DECLARE
  definition text;
  updated text;
  anchor text;
  receipt_check constant text := $check$IF EXISTS (SELECT FROM jumia_order_private.canonical_insert_permit p
    WHERE p.admission_xid=pg_catalog.pg_current_xact_id_if_assigned())
  THEN RAISE lock_not_available; END IF;
$check$;
  guard regprocedure := 'private.enforce_storefront_order_route_context()'::regprocedure;
  sa regprocedure := 'jumia_order_private.import_work_member(uuid,text,text,jsonb,jsonb)'::regprocedure;
  oauth regprocedure := 'jumia_order_private.import_native_oauth_order_member_with_cache(uuid,text,text,jsonb,jsonb,jsonb,jsonb)'::regprocedure;
BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc
    WHERE oid IN (guard,sa,oauth) AND proowner <> (
      SELECT relowner FROM pg_catalog.pg_class
      WHERE oid='jumia_order_private.canonical_insert_permit'::regclass)
  ) THEN
    RAISE EXCEPTION 'unexpected Jumia order admission owner';
  END IF;

  definition := pg_catalog.pg_get_functiondef(guard);
  anchor := $old$  IF v_role = 'service_role' THEN$old$;
  IF (length(definition)-length(replace(definition,anchor,'')))<>length(anchor) THEN
    RAISE EXCEPTION 'storefront order guard source changed';
  END IF;
  EXECUTE replace(definition,anchor,$new$  -- An exact owner-private permit is consumed by this insert only.
  IF NEW.source = 'jumia' AND NEW.external_source = 'jumia' AND NEW.payment_method = 'jumia' THEN
    DELETE FROM jumia_order_private.canonical_insert_permit p
    WHERE p.canonical_id = NEW.id AND p.admission_xid = pg_catalog.pg_current_xact_id_if_assigned()
      AND p.merchant_id = NEW.merchant_id AND p.provider_order_id = NEW.external_id COLLATE "C"
      AND p.metadata_sha256 = pg_catalog.sha256(pg_catalog.convert_to(NEW.import_metadata::text,'UTF8'));
    IF FOUND THEN
      RETURN NEW;
    END IF;
  END IF;

$new$||anchor);

  definition := pg_catalog.pg_get_functiondef(sa);
  anchor := $old$      r.canonical_id:=gen_random_uuid();
      INSERT INTO public.orders$old$;
  IF (length(definition)-length(replace(definition,anchor,'')))<>length(anchor) THEN
    RAISE EXCEPTION 'Jumia Self Authorization canonical insert source changed';
  END IF;
  updated := replace(definition,anchor,$new$      r.canonical_id:=gen_random_uuid();
      IF jumia_order_private.issue_canonical_insert_permit(l.id,r.canonical_id,p_order,p_listing,
        jsonb_build_object('platform','jumia','shopId',l.shop_id,'marketplaceKey',l.marketplace_key,'jumiaOrderId',p_order,
          'jumiaOrderNumber',p_projection->>'jumia_order_number','jumiaStatus',p_projection->>'jumia_status','jumiaUpdatedAt',m.updated_at_text,
          'workIntegrationId',l.integration_id,'workAuthorizationId',l.authorization_id,'workEnvironment',l.environment))
        IS NOT TRUE THEN RAISE lock_not_available; END IF;
      INSERT INTO public.orders$new$);
  anchor := $old$      -- Authorized new parents reuse the item primitive without patching fulfillment.$old$;
  IF (length(updated)-length(replace(updated,anchor,'')))<>length(anchor) THEN
    RAISE EXCEPTION 'Jumia Self Authorization canonical receipt source changed';
  END IF;
  EXECUTE replace(updated,anchor,'      '||receipt_check||anchor);

  definition := pg_catalog.pg_get_functiondef(oauth);
  anchor := $old$  INSERT INTO public.orders$old$;
  IF (length(definition)-length(replace(definition,anchor,'')))<>length(anchor) THEN
    RAISE EXCEPTION 'Jumia OAuth canonical insert source changed';
  END IF;
  updated := replace(definition,anchor,$new$  IF jumia_order_private.issue_canonical_insert_permit(l.id,canonical_id,p_order,p_listing,metadata)
    IS NOT TRUE THEN RAISE lock_not_available; END IF;
  INSERT INTO public.orders$new$);
  anchor := $old$  PERFORM public.replace_order_items(canonical_id,p_items,l.merchant_id,true,NULL);$old$;
  IF (length(updated)-length(replace(updated,anchor,'')))<>length(anchor) THEN
    RAISE EXCEPTION 'Jumia OAuth canonical receipt source changed';
  END IF;
  EXECUTE replace(updated,anchor,'  '||receipt_check||anchor);
END;
$migration$;

COMMIT;
