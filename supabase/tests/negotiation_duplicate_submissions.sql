-- Replays should never reach the AFTER INSERT notification trigger.
BEGIN;
ALTER TABLE public.negotiation_requests DISABLE TRIGGER trigger_new_negotiation;
INSERT INTO auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data
)
VALUES (
  'fe154d43-0000-4000-8000-000000000102',
  '00000000-0000-0000-0000-000000000000',
  'authenticated',
  'authenticated',
  'negotiation-retry-owner@example.com',
  'test',
  now(),
  now(),
  now(),
  '{}',
  '{}'
);

SELECT pg_catalog.set_config(
  'app.audit_actor_user_id',
  'fe154d43-0000-4000-8000-000000000102',
  true
);

INSERT INTO public.merchants (id, user_id, email, business_name, slug)
VALUES (
  'fe154d43-0000-4000-8000-000000000101',
  'fe154d43-0000-4000-8000-000000000102',
  'negotiation-retry-owner@example.com',
  'Negotiation Contact Test',
  'negotiation-retry-test'
);

INSERT INTO storage.objects(bucket_id, name, metadata)
SELECT 'negotiation-evidence', 'fe154d43-0000-4000-8000-000000000101/' || filename,
  jsonb_build_object('eTag', fingerprint, 'size', 5500)
FROM (VALUES ('a.jpg','same'), ('b.jpg','same'), ('c.jpg','other')) AS proofs(filename,fingerprint);

SET LOCAL ROLE anon;
INSERT INTO public.negotiation_requests (
  merchant_id, session_id, customer_phone, type, item_info, offered_price, evidence_url
)
SELECT 'fe154d43-0000-4000-8000-000000000101', session_key, phone, 'single', '{"id":"a"}'::jsonb,
  price, 'fe154d43-0000-4000-8000-000000000101/' || filename
FROM (VALUES
  ('mobile-first','2348031234567',9000,'a.jpg'),
  ('mobile-other','2348031234567',9000,'b.jpg'),
  ('mobile-photo','2348031234567',9000,'c.jpg'),
  ('mobile-price','2348031234567',9100,'a.jpg'),
  ('mobile-contact','2348031234568',9000,'a.jpg'),
  ('web-other','2348031234567',9000,'a.jpg')
) AS offers(session_key,phone,price,filename);
RESET ROLE;

DO $$
BEGIN
  IF (SELECT count(*) FROM public.negotiation_requests
      WHERE merchant_id = 'fe154d43-0000-4000-8000-000000000101') <> 5 THEN
    RAISE EXCEPTION 'Only the repeated upload should be suppressed';
  END IF;
END;
$$;

UPDATE public.negotiation_requests SET status = 'rejected'
WHERE merchant_id = 'fe154d43-0000-4000-8000-000000000101' AND session_id = 'mobile-first';

-- Exact retry after a merchant decision succeeds without reopening the offer.
INSERT INTO public.negotiation_requests (
  id, merchant_id, session_id, customer_phone, type, item_info, offered_price, evidence_url
)
SELECT id, merchant_id, session_id, customer_phone, type, item_info, offered_price, evidence_url
FROM public.negotiation_requests
WHERE merchant_id = 'fe154d43-0000-4000-8000-000000000101' AND session_id = 'mobile-first';

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM public.negotiation_requests
    WHERE merchant_id = 'fe154d43-0000-4000-8000-000000000101'
      AND session_id = 'mobile-first' AND status = 'rejected') THEN
    RAISE EXCEPTION 'Replay changed the original decision';
  END IF;
END;
$$;
ROLLBACK;
