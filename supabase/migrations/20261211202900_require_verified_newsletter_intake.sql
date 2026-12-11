-- Apply after deploying the web route with a working newsletter-intake token.
REVOKE ALL ON FUNCTION public.subscribe_newsletter(text, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;

-- Public subscribers reach the table through the verified intake function.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.newsletter_subscribers
  FROM PUBLIC, anon, authenticated;
DROP POLICY "Public can subscribe" ON public.newsletter_subscribers;
DROP POLICY "Unified update access for subscribers" ON public.newsletter_subscribers;
