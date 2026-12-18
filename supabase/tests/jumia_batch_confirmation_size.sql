BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
\ir pgtap_public_execute.sql
SET LOCAL search_path = public, extensions;
SELECT plan(3);

INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES ('11111111-1111-4111-8111-111111111801', '00000000-0000-0000-0000-000000000000',
  'authenticated','authenticated','size-owner@example.test','test',now(),now(),now(),'{}','{}');
SET LOCAL app.audit_actor_user_id = '11111111-1111-4111-8111-111111111801';
INSERT INTO public.merchants (id,user_id,email,business_name,slug,plan_tier,premium_features)
VALUES ('22222222-2222-4222-8222-222222222811','11111111-1111-4111-8111-111111111801',
  'size-owner@example.test','Size Merchant','synthetic-jumia-size','pro','[]');
SET LOCAL app.audit_actor_user_id TO DEFAULT;

-- Transaction-local fixture isolates the handoff boundary from catalog size.
-- Include multibyte and JSON-escaped characters. The real resolver and exact
-- replay are covered separately by jumia_verified_batch_handoff.sql.
CREATE OR REPLACE FUNCTION private.resolve_jumia_exact_batch_v1(
  p_merchant uuid, p_integration uuid, p_selection uuid, p_category uuid,
  p_jumia_category text
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  digest text := 'jumia-exact-batch-v1:' || repeat('a',64);
  prefix text := repeat('é"', 500000);
  overhead integer := octet_length(jsonb_build_object('sku',prefix,
    'idempotencyKey','r7-confirmed:' || digest)::text);
BEGIN
  RETURN jsonb_build_object('digest',digest,'intent',jsonb_build_object('sku',
    prefix || repeat('x',2097152 - overhead + (p_jumia_category = '43')::integer)));
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111801',true);
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('test.jumia_size_refs',jsonb_build_object(
  'merchantId','22222222-2222-4222-8222-222222222811',
  'sourceCategoryId','33333333-3333-4333-8333-333333333811',
  'selectionId','44444444-4444-4444-8444-444444444811',
  'integrationId','55555555-5555-4555-8555-555555555811',
  'jumiaCategoryCode','42')::text,true);
SELECT is(handoff_jumia_export_batch_v1(current_setting('test.jumia_size_refs')::jsonb)->>'digest',
  'jumia-exact-batch-v1:' || repeat('a',64),'preview permits exactly 2 MiB including the canonical key');
SELECT throws_ok($q$SELECT handoff_jumia_export_batch_v1(current_setting('test.jumia_size_refs')::jsonb
  || '{"jumiaCategoryCode":"43"}')$q$,'22023','Jumia export intent exceeds bounded request limits',
  'preview refuses one excess byte including the canonical key');
SELECT throws_ok($q$SELECT handoff_jumia_export_batch_v1(current_setting('test.jumia_size_refs')::jsonb
  || jsonb_build_object('digest','jumia-exact-batch-v1:' || repeat('a',64),
    'idempotencyKey','r7-confirmed:jumia-exact-batch-v1:' || repeat('a',65)))$q$,
  '22023','Jumia export intent exceeds bounded request limits',
  'confirmation measures the actual custom key and refuses one excess byte');

DO $$
DECLARE diagnostic text;
BEGIN
  FOR diagnostic IN SELECT * FROM finish() LOOP
    RAISE EXCEPTION 'Jumia confirmation size contract failed: %', diagnostic;
  END LOOP;
END $$;
ROLLBACK;
