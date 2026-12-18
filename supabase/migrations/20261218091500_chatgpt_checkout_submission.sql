SET LOCAL lock_timeout = '3s';

-- Order insertion records a checkout submission, never payment. Deliveries
-- become visible only on commit. No customer data or credentials in the queue.
CREATE FUNCTION eventing.chatgpt_checkout_submission_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
 IF TG_TABLE_SCHEMA <> 'public' OR TG_TABLE_NAME <> 'orders' OR TG_OP <> 'INSERT'
    OR NEW.source IS DISTINCT FROM 'online_store'
    OR (NEW.ad_tracking @> '{"chatgptConsent":true,"analyticsConsent":true}'::jsonb) IS NOT TRUE
 THEN RETURN NEW; END IF;
 IF EXISTS (
   SELECT 1 FROM public.merchant_feature_settings s
   JOIN public.merchant_chatgpt_ads_credentials c USING (merchant_id)
   WHERE s.merchant_id=NEW.merchant_id AND NULLIF(btrim(s.chatgpt_pixel_id),'') IS NOT NULL
 ) THEN
   PERFORM eventing.enqueue_domain_event_v1(
     'database','database','chatgpt-checkout:'||NEW.id,'checkout:'||NEW.id,
     'analytics.checkout_submitted.v1','order',NEW.id::text,NEW.merchant_id,
     '{"schema":"public","table":"orders","operation":"INSERT"}'::jsonb,
     jsonb_build_object('order_id',NEW.id),'{"environment":"database"}'::jsonb
   );
 END IF;
 RETURN NEW;
EXCEPTION WHEN query_canceled OR OTHERS THEN
 -- Analytics outages must not abort a purchase. Never log the row or error body.
 RAISE WARNING 'chatgpt_checkout_enqueue_failed (%)', SQLSTATE;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION eventing.chatgpt_checkout_submission_v1() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER chatgpt_checkout_submission_after_insert
 AFTER INSERT ON public.orders FOR EACH ROW
 WHEN (NEW.source='online_store' AND NEW.ad_tracking @> '{"chatgptConsent":true,"analyticsConsent":true}'::jsonb)
 EXECUTE FUNCTION eventing.chatgpt_checkout_submission_v1();
