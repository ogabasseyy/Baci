-- Provision the scoped path before the web worker starts using it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'newsletter_intake') THEN
    CREATE ROLE newsletter_intake NOLOGIN NOINHERIT NOBYPASSRLS;
  END IF;
END;
$$;

GRANT newsletter_intake TO authenticator;
GRANT USAGE ON SCHEMA public TO newsletter_intake;
GRANT EXECUTE ON FUNCTION public.subscribe_newsletter(text, uuid, text) TO newsletter_intake;
