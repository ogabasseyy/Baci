-- Standalone disposable PostgreSQL fixture. Run against an empty database only.
\set ON_ERROR_STOP on
CREATE SCHEMA eventing;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE TABLE public.orders(id uuid PRIMARY KEY, merchant_id uuid, source text, ad_tracking jsonb);
CREATE TABLE public.merchant_feature_settings(merchant_id uuid PRIMARY KEY, chatgpt_pixel_id text);
CREATE TABLE public.merchant_chatgpt_ads_credentials(merchant_id uuid PRIMARY KEY);
CREATE TABLE public.queue_fixture(name text, identity_key text PRIMARY KEY, payload jsonb);
CREATE FUNCTION eventing.enqueue_domain_event_v1(text,text,text,text,text,text,text,uuid,jsonb,jsonb,jsonb)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF $1 <> 'database' OR $2 <> 'database' OR $4 <> 'checkout:'||$7 OR $6 <> 'order'
   OR $9->>'operation' <> 'INSERT' OR $10 <> jsonb_build_object('order_id',$7)
   OR $11->>'environment' <> 'database' THEN RAISE EXCEPTION 'bad envelope'; END IF;
 IF current_setting('fixture.simulate_timeout',true)='yes' THEN RAISE query_canceled; END IF;
 INSERT INTO public.queue_fixture VALUES ($5,$3,$10);
END $$;
BEGIN;
\ir ../20261218091500_chatgpt_checkout_submission.sql
COMMIT;
INSERT INTO public.merchant_feature_settings VALUES ('00000000-0000-4000-8000-000000000001','test');
INSERT INTO public.merchant_chatgpt_ads_credentials SELECT merchant_id FROM public.merchant_feature_settings;
DO $$
DECLARE merchant uuid := '00000000-0000-4000-8000-000000000001';
  consent jsonb := '{"chatgptConsent":true,"analyticsConsent":true}';
  checkout uuid := gen_random_uuid();
BEGIN
 INSERT INTO public.orders VALUES
  (gen_random_uuid(),merchant,'online_store',NULL),
  (gen_random_uuid(),merchant,'online_store',consent-'chatgptConsent'),
  (gen_random_uuid(),merchant,'online_store',consent||'{"analyticsConsent":false}'),
  (gen_random_uuid(),merchant,'online_store',consent||'{"chatgptConsent":"true"}'),
  (gen_random_uuid(),merchant,'physical',consent),
  (gen_random_uuid(),gen_random_uuid(),'online_store',consent),
  (checkout,merchant,'online_store',consent);
 UPDATE public.orders SET ad_tracking=consent;
 IF (SELECT count(*) FROM public.queue_fixture) <> 1 OR NOT EXISTS (
 SELECT FROM public.queue_fixture WHERE name='analytics.checkout_submitted.v1'
 AND identity_key='chatgpt-checkout:'||checkout AND payload=jsonb_build_object('order_id',checkout)
 ) THEN RAISE EXCEPTION 'submission routing failed'; END IF;
 IF has_function_privilege('authenticated','eventing.chatgpt_checkout_submission_v1()','EXECUTE')
 THEN RAISE EXCEPTION 'trigger exposed'; END IF;
 PERFORM set_config('fixture.simulate_timeout','yes',true);
 INSERT INTO public.orders VALUES (gen_random_uuid(),merchant,'online_store',consent);
 PERFORM set_config('fixture.simulate_timeout','no',true);
 DROP TABLE public.queue_fixture;
 INSERT INTO public.orders VALUES (gen_random_uuid(),merchant,'online_store',consent);
END $$;
