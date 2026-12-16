BEGIN;
INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('ba496000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'builder-banner-owner@example.invalid'),
  ('ba496000-0000-4000-8000-0000000000a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'builder-banner-outsider@example.invalid'),
  ('ba496000-0000-4000-8000-0000000000a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'builder-banner-staff-allowed@example.invalid'),
  ('ba496000-0000-4000-8000-0000000000a4', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'builder-banner-staff-denied@example.invalid');

SELECT set_config('request.jwt.claim.sub','ba496000-0000-4000-8000-0000000000a1',true);
INSERT INTO public.merchants (id, user_id, email, business_name, slug, country, payout_currency)
VALUES ('ba496000-0000-4000-8000-0000000000b1', 'ba496000-0000-4000-8000-0000000000a1', 'builder-banner-owner@example.invalid', 'Synthetic Builder Banner Store', 'synthetic-builder-banner', 'NG', 'NGN');
INSERT INTO public.staff_members (merchant_id, user_id, email, role, permissions, status) VALUES
  ('ba496000-0000-4000-8000-0000000000b1', 'ba496000-0000-4000-8000-0000000000a3', 'builder-banner-staff-allowed@example.invalid', 'blog_manager', '{"builder":{"edit":true},"dashboard":{"view":true}}'::jsonb, 'active'),
  ('ba496000-0000-4000-8000-0000000000b1', 'ba496000-0000-4000-8000-0000000000a4', 'builder-banner-staff-denied@example.invalid', 'blog_manager', '{"builder":{"edit":false},"dashboard":{"view":false}}'::jsonb, 'active');
RESET ROLE;
SELECT set_config('request.jwt.claim.role', '', true);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', 'ba496000-0000-4000-8000-0000000000a3', true);
DO $$
DECLARE
  prefix text := 'ba496000-0000-4000-8000-0000000000b1/builder/';
  filename text := gen_random_uuid()::text || '.webp';
  candidate record;
BEGIN
  INSERT INTO storage.objects(bucket_id, name, metadata)
  VALUES ('media', prefix || filename, '{"mimetype":"image/webp"}');

  FOR candidate IN SELECT * FROM (VALUES
    ('ba496000-0000-4000-8000-0000000000b2/builder/' || filename, 'image/webp'),
    (prefix || 'extra/' || filename, 'image/webp'),
    (prefix || gen_random_uuid()::text || '.webp', 'text/html')
  ) AS v(path, mime) LOOP
    BEGIN
      INSERT INTO storage.objects(bucket_id, name, metadata)
      VALUES ('media', candidate.path, jsonb_build_object('mimetype', candidate.mime));
      RAISE EXCEPTION 'unexpected template banner grant';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;

  PERFORM set_config('request.jwt.claim.sub', 'ba496000-0000-4000-8000-0000000000a4', true);
  BEGIN
    INSERT INTO storage.objects(bucket_id, name, metadata)
    VALUES ('media', prefix || gen_random_uuid()::text || '.webp', '{"mimetype":"image/webp"}');
    RAISE EXCEPTION 'staff without builder edit uploaded a banner';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
ROLLBACK;
