-- Run after chronological replay. Use the real storefront BEFORE INSERT
-- trigger on synthetic rows; this suite leaves no orders or claim state.
BEGIN;

-- A service audit actor is needed only to seed the synthetic merchant.
SET LOCAL request.jwt.claims = '{}';
SET LOCAL request.jwt.claim.sub = '';
SET LOCAL request.jwt.claim.role = 'service_role';
INSERT INTO public.merchants (
  id,email,business_name,slug,is_published,payout_currency,vat_registration_status
) VALUES (
  '7a120000-0000-4000-8000-000000000001', 'jumia-admission@example.invalid',
  'Jumia Admission Fixture', 'jumia-order-admission-fixture', true, 'NGN', 'registered'
);
SET LOCAL request.jwt.claim.role = '';

DO $admission$
DECLARE
  fixture_merchant constant uuid:='7a120000-0000-4000-8000-000000000001';
  shape record;
  external_key text;
  metadata jsonb;
  admitted uuid;
BEGIN
  IF auth.uid() IS NOT NULL OR coalesce(auth.role(),'')<>'' OR coalesce(auth.jwt(),'{}'::jsonb)<>'{}'::jsonb THEN
    RAISE EXCEPTION 'order admission fixture retained an authentication claim';
  END IF;

  FOR shape IN SELECT * FROM (VALUES
    ('ordinary','online_store','paystack',NULL),
    ('oauth','jumia','jumia','oauth'),
    ('self-auth','jumia','jumia','jumia-ng')
  ) AS input(kind,source,payment_method,marketplace_key) LOOP
    external_key:=CASE WHEN shape.marketplace_key IS NOT NULL THEN 'fixture-admission-'||shape.kind END;
    metadata:=CASE WHEN external_key IS NULL THEN '{}'::jsonb ELSE jsonb_build_object(
      'platform','jumia','shopId','7a120000-0000-4000-8000-000000000002','marketplaceKey',shape.marketplace_key,
      'jumiaOrderId',external_key,'jumiaOrderNumber',external_key,'jumiaStatus','pending',
      'jumiaUpdatedAt','2026-12-03T12:00:00Z','workIntegrationId','7a120000-0000-4000-8000-000000000003',
      'workEnvironment','staging')||CASE WHEN shape.kind='oauth' THEN jsonb_build_object(
        'workOAuthFamilyId','7a120000-0000-4000-8000-000000000004','workCountryCode','NG') ELSE jsonb_build_object(
        'workAuthorizationId','7a120000-0000-4000-8000-000000000005') END END;
    BEGIN
      INSERT INTO public.orders (
        merchant_id,order_number,source,payment_method,total,subtotal,currency,external_source,external_id,import_metadata
      ) VALUES (
        fixture_merchant,'fixture-admission-'||shape.kind,shape.source,shape.payment_method,100,100,'NGN',
        CASE WHEN external_key IS NOT NULL THEN 'jumia' END,external_key,metadata
      );
      RAISE EXCEPTION 'unscoped % order reached the canonical table',shape.kind;
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM<>'storefront_order_route_context_required' THEN RAISE; END IF;
    END;
  END LOOP;

  -- Model the existing authenticated route claim, not the new scheduler permit.
  PERFORM set_config('request.jwt.claims',jsonb_build_object(
    'role','authenticated','storefront_order_context','route',
    'storefront_order_merchant_id','7a120000-0000-4000-8000-000000000006')::text,true);
  BEGIN
    INSERT INTO public.orders(merchant_id,order_number,source,total,subtotal,currency)
      VALUES(fixture_merchant,'fixture-admission-wrong-route','online_store',100,100,'NGN');
    RAISE EXCEPTION 'a wrong-merchant storefront route claim admitted the order';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM<>'storefront_order_route_context_required' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claims',jsonb_build_object(
    'role','authenticated','storefront_order_context','route','storefront_order_merchant_id',fixture_merchant)::text,true);
  INSERT INTO public.orders(merchant_id,order_number,source,total,subtotal,currency)
    VALUES(fixture_merchant,'fixture-admission-matching-route','online_store',100,100,'NGN') RETURNING id INTO admitted;
  IF admitted IS NULL OR (SELECT count(*) FROM public.orders WHERE merchant_id=fixture_merchant)<>1 THEN
    RAISE EXCEPTION 'the matching storefront route did not admit exactly its own order';
  END IF;
END $admission$;

DO $acl$
DECLARE
  permits constant regclass:=to_regclass('jumia_order_private.canonical_insert_permit');
  issuers oid[];
  actor regrole;
  actor_name text;
BEGIN
  SELECT array_agg(p.oid) INTO issuers
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='jumia_order_private' AND p.proname='issue_canonical_insert_permit' AND p.prokind='f';
  IF permits IS NULL OR coalesce(cardinality(issuers),0)<>1 THEN
    RAISE EXCEPTION 'expected exactly one private canonical admission permit table and issuer';
  END IF;

  FOREACH actor_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler'] LOOP
    actor:=to_regrole(actor_name);
    IF actor IS NULL THEN CONTINUE; END IF;
    IF has_table_privilege(actor::oid,permits,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_any_column_privilege(actor::oid,permits,'SELECT,INSERT,UPDATE,REFERENCES')
      OR has_function_privilege(actor::oid,issuers[1],'EXECUTE') THEN
      RAISE EXCEPTION '% has direct canonical admission permit authority',actor_name;
    END IF;
  END LOOP;
END $acl$;

SET LOCAL request.jwt.claims = '{}';

DO $one_use$
DECLARE
  fixture_merchant constant uuid:='7a120000-0000-4000-8000-000000000001';
  canonical constant uuid:='7a120000-0000-4000-8000-000000000007';
  other_id constant uuid:='7a120000-0000-4000-8000-000000000008';
  provider_order constant text:='fixture-admission-one-use';
  listing constant text:='v1:sha256:'||repeat('e',64);
  metadata constant jsonb:=jsonb_build_object('platform','jumia','shopId','7a120000-0000-4000-8000-000000000002',
    'marketplaceKey','oauth','jumiaOrderId',provider_order,'jumiaOrderNumber',provider_order,'jumiaStatus','pending',
    'jumiaUpdatedAt','2026-12-03T12:00:00Z','workIntegrationId','7a120000-0000-4000-8000-000000000003',
    'workOAuthFamilyId','7a120000-0000-4000-8000-000000000004','workCountryCode','NG','workEnvironment','staging');
  mismatch record;
BEGIN
  -- Lost or stale scope is a normal held result, not a SQL permission error.
  IF jumia_order_private.issue_canonical_insert_permit(gen_random_uuid(),canonical,provider_order,listing,metadata)
      IS DISTINCT FROM false
    OR EXISTS (SELECT FROM jumia_order_private.canonical_insert_permit WHERE canonical_id=canonical)
  THEN
    RAISE EXCEPTION 'the admission issuer accepted a non-existent lease';
  END IF;

  -- The real import suites exercise issuance with verified live leases.
  -- An owner-seeded synthetic receipt isolates consumption and its exact binding.
  INSERT INTO jumia_order_private.canonical_insert_permit (
    canonical_id,admission_xid,merchant_id,provider_order_id,metadata_sha256
  ) VALUES (canonical,'1'::xid8,fixture_merchant,provider_order,sha256(convert_to(metadata::text,'UTF8')));
  BEGIN
    INSERT INTO public.orders (
      id,merchant_id,order_number,source,payment_method,total,subtotal,currency,external_source,external_id,import_metadata
    ) VALUES (canonical,fixture_merchant,'fixture-admission-old-transaction','jumia','jumia',100,100,'NGN','jumia',provider_order,metadata);
    RAISE EXCEPTION 'the canonical insert guard accepted a permit from another transaction';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM<>'storefront_order_route_context_required' THEN RAISE; END IF;
  END;
  UPDATE jumia_order_private.canonical_insert_permit SET admission_xid=pg_current_xact_id() WHERE canonical_id=canonical;

  FOR mismatch IN SELECT * FROM (VALUES
    ('canonical',other_id,fixture_merchant,provider_order,metadata),
    ('merchant',canonical,other_id,provider_order,metadata),
    ('provider order',canonical,fixture_merchant,provider_order||'-other',metadata),
    ('metadata',canonical,fixture_merchant,provider_order,metadata||'{"workCountryCode":"KE"}'::jsonb)
  ) AS candidate(kind,order_id,merchant_id,external_id,import_metadata) LOOP
    BEGIN
      INSERT INTO public.orders (
        id,merchant_id,order_number,source,payment_method,total,subtotal,currency,external_source,external_id,import_metadata
      ) VALUES (
        mismatch.order_id,mismatch.merchant_id,'fixture-admission-mismatch-'||mismatch.kind,
        'jumia','jumia',100,100,'NGN','jumia',mismatch.external_id,mismatch.import_metadata
      );
      RAISE EXCEPTION 'the canonical insert guard accepted a different %',mismatch.kind;
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM<>'storefront_order_route_context_required' THEN RAISE; END IF;
    END;
  END LOOP;

  INSERT INTO public.orders (
    id,merchant_id,order_number,source,payment_method,total,subtotal,currency,external_source,external_id,import_metadata
  ) VALUES (canonical,fixture_merchant,'fixture-admission-exact','jumia','jumia',100,100,'NGN','jumia',provider_order,metadata);
  IF EXISTS(SELECT FROM jumia_order_private.canonical_insert_permit WHERE canonical_id=canonical) THEN
    RAISE EXCEPTION 'the exact canonical insert did not consume its permit';
  END IF;
  BEGIN
    INSERT INTO public.orders (
      id,merchant_id,order_number,source,payment_method,total,subtotal,currency,external_source,external_id,import_metadata
    ) VALUES (canonical,fixture_merchant,'fixture-admission-repeated','jumia','jumia',100,100,'NGN','jumia',provider_order,metadata);
    RAISE EXCEPTION 'the canonical insert accepted an already consumed permit';
  EXCEPTION WHEN insufficient_privilege THEN
    -- Catch the actual BEFORE INSERT guard, not a subsequent duplicate ID error.
    IF SQLERRM<>'storefront_order_route_context_required' THEN RAISE; END IF;
  END;
END $one_use$;

ROLLBACK;
