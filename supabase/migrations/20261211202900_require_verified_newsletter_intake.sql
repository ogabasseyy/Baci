-- Apply after deploying the web route with a working newsletter-intake token.
REVOKE ALL ON FUNCTION public.subscribe_newsletter(text, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
